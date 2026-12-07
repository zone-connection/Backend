import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  CreciProcessoStatus,
  LoginFailureReason,
  MfaDecision,
  Role,
  User,
  UserStatus,
} from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { randomBytes, createHash, timingSafeEqual } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { PresenceService } from '../presence/presence.service';
import { MediaService } from '../media/media.service';
import { publicUserSelect, PublicUser } from '../common/utils/user-select';
import {
  tenantBrandingSelect,
  tenantOzapFlagSelect,
  withOzapConnectionFlag,
  type TenantBranding,
} from '../common/utils/tenant-branding';
import { normalizeCor } from '../common/utils/cor';
import { AccountMailService } from '../mailer/account-mail.service';
import { MfaService } from './mfa/mfa.service';
import {
  isDeliverableEmail,
  parseOptionalNotifyEmail,
} from '../mailer/mailer.service';
import {
  DAILY_FAILURE_WINDOW_MS,
  DAILY_LOCKOUT_DURATION_MS,
  LOCKOUT_DURATION_MS,
  MAX_FAILED_LOGIN_ATTEMPTS,
  PASSWORD_RESET_TTL_MS,
  SALT_ROUNDS,
} from '../config/security.constants';
import { formatLockoutWait, lockoutWaitMinutes } from './login-lockout';
import { normalizePasswordPlain } from '../common/utils/password-plain';
import { JwtPayload } from './strategies/jwt.strategy';
import { UpdateAppearanceDto } from './dto/update-appearance.dto';
import { sanitizeUserPermissions } from '../common/utils/user-permissions';
import { applyPlanoModules, tenantTemTarefas } from '../tenants/tenant-plan';
import { isCorretorLike } from '../common/utils/roles';
import { corretorTemVendaVinculada } from '../common/utils/corretor-venda';

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
}

export type AuthUserPayload = PublicUser & {
  tenant: TenantBranding | null;
  temVendaVinculada?: boolean;
  mfaDecisionPending?: boolean;
  mfaSetupPending?: boolean;
};

export interface AuthResult extends AuthTokens {
  user: AuthUserPayload;
}

export type LoginOutcome =
  | ({ status: 'authenticated' } & AuthResult)
  | { status: 'mfa'; mfaToken: string }
  | { status: 'setup'; setupToken: string }
  | { status: 'decision'; decisionToken: string };

/** Origem da requisição, usada na trilha de auditoria. */
export interface RequestContext {
  ip?: string;
  userAgent?: string;
}

/** Mensagem única para qualquer falha de credencial — não revela se o e-mail existe. */
const GENERIC_CREDENTIALS_ERROR = 'Credenciais inválidas.';

function stripTenantStatus<T extends { status: UserStatus }>(
  tenant: T,
): Omit<T, 'status'> {
  const { status, ...branding } = tenant;
  void status;
  return branding;
}

/**
 * Hash descartável usado quando o e-mail não existe. Comparar contra ele faz
 * a resposta levar o mesmo tempo de um usuário real, impedindo descobrir
 * contas válidas medindo a latência.
 */
const DUMMY_HASH = bcrypt.hashSync('timing-attack-placeholder', SALT_ROUNDS);

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly presence: PresenceService,
    private readonly media: MediaService,
    private readonly accountMail: AccountMailService,
    private readonly mfa: MfaService,
  ) {}

  async login(
    email: string,
    password: string,
    context: RequestContext = {},
    tenantSlug?: string,
  ): Promise<LoginOutcome> {
    const normalizedEmail = email.toLowerCase().trim();
    password = normalizePasswordPlain(password) ?? password;

    // O bloqueio é contado por e-mail na trilha de auditoria — vale também
    // para e-mails inexistentes, então a resposta é idêntica nos dois casos
    // e não dá para descobrir quais contas existem.
    const waitMinutes = await this.lockoutWaitMinutesFor(normalizedEmail);
    if (waitMinutes !== null) {
      await this.recordAttempt(normalizedEmail, false, context, 'conta_bloqueada');
      throw new ForbiddenException(
        `Muitas tentativas de acesso. Tente novamente em ${formatLockoutWait(waitMinutes)}.`,
      );
    }

    const user = await this.resolveLoginUser(normalizedEmail, tenantSlug);

    // Mesmo sem usuário, roda um bcrypt para igualar o tempo de resposta.
    const passwordMatches = await bcrypt.compare(
      password,
      user?.password ?? DUMMY_HASH,
    );

    if (!user || !passwordMatches) {
      await this.registerFailure(
        user,
        normalizedEmail,
        context,
        user ? 'senha_incorreta' : 'usuario_inexistente',
      );
      throw new UnauthorizedException(GENERIC_CREDENTIALS_ERROR);
    }

    // A senha confere: só agora é seguro informar que a conta está inativa,
    // porque quem chegou aqui já conhece a credencial.
    if (user.status === UserStatus.inativo) {
      await this.recordAttempt(normalizedEmail, false, context, 'usuario_inativo');
      throw new ForbiddenException(
        'Usuário inativo. Contate o administrador.',
      );
    }

    await this.assertTenantAllowsAccess(user.tenantId, async () => {
      await this.recordAttempt(normalizedEmail, false, context, 'usuario_inativo');
    });

    const gate = this.mfa.gate(user);
    if (gate === 'codigo') {
      return {
        status: 'mfa',
        mfaToken: await this.mfa.issuePending(user.id, 'mfa_verify'),
      };
    }
    if (gate === 'configurar') {
      return {
        status: 'setup',
        setupToken: await this.mfa.issuePending(user.id, 'mfa_setup'),
      };
    }
    return { status: 'authenticated', ...(await this.finishLogin(user, context)) };
  }

  async verifyMfa(mfaToken: string, code: string, context: RequestContext = {}) {
    const user = await this.mfa.readPending(mfaToken, 'mfa_verify');
    await this.mfa.verifyLoginCode(user, code);
    return this.finishLogin(user, context);
  }

  async recoverMfa(mfaToken: string, recoveryCode: string, context: RequestContext = {}) {
    const user = await this.mfa.readPending(mfaToken, 'mfa_verify');
    await this.mfa.recover(user, recoveryCode);
    return this.finishLogin(user, context);
  }

  async beginMfaSetup(setupToken: string) {
    const user = await this.mfa.readPending(setupToken, 'mfa_setup');
    return this.mfa.beginSetup(user);
  }

  async confirmMfaSetup(setupToken: string, code: string, context: RequestContext = {}) {
    const user = await this.mfa.readPending(setupToken, 'mfa_setup');
    const recovery = await this.mfa.confirmSetup(user, code);
    const session = await this.finishLogin(
      { ...user, totpEnabledAt: new Date() },
      context,
    );
    return { ...session, recoveryCodes: recovery.recoveryCodes };
  }

  mfaStatus(userId: string) {
    return this.mfa.status(userId);
  }

  async mfaEnable(userId: string) {
    const user = await this.requireUser(userId);
    if (user.role === Role.super_admin && user.totpEnabledAt) {
      throw new BadRequestException('Use a reconfiguração após confirmar o código atual.');
    }
    return this.mfa.beginSetup(user);
  }

  async mfaConfirm(userId: string, code: string) {
    const user = await this.requireUser(userId);
    return this.mfa.confirmSetup(user, code);
  }

  async mfaDisable(userId: string, password: string, code: string) {
    const user = await this.requireUser(userId);
    await this.mfa.disable(user, password, code);
  }

  private async requireUser(userId: string): Promise<User> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException('Sessão inválida.');
    return user;
  }

  async decideMfaInSession(
    userId: string,
    choice: 'manter' | 'recusar',
    password = '',
    code = '',
  ) {
    const user = await this.requireUser(userId);
    await this.mfa.decide(user, choice, password, code);
  }

  async decideMfa(
    decisionToken: string,
    choice: 'manter' | 'recusar',
    password: string,
    context: RequestContext = {},
  ): Promise<LoginOutcome | { status: 'setup'; setupToken: string }> {
    const user = await this.mfa.readPending(decisionToken, 'mfa_decision');
    await this.mfa.decide(user, choice, password);
    if (choice === 'recusar') {
      return this.finishLogin(
        { ...user, mfaDecision: MfaDecision.recusar },
        context,
      ).then((session) => ({ status: 'authenticated' as const, ...session }));
    }
    return {
      status: 'setup',
      setupToken: await this.mfa.issuePending(user.id, 'mfa_setup'),
    };
  }

  private async finishLogin(
    user: User,
    context: RequestContext,
  ): Promise<AuthResult> {
    const tokens = await this.issueTokens(user);
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        lastLoginAt: new Date(),
        failedLoginAttempts: 0,
        lockedUntil: null,
        hashedRefreshToken: await bcrypt.hash(tokens.refreshToken, SALT_ROUNDS),
      },
    });
    await this.recordAttempt(user.email, true, context);
    await this.presence.heartbeat(user.id, user.tenantId);
    return { ...tokens, user: await this.toPublicUser(user) };
  }

  /**
   * Impede login e renovação de sessão quando a imobiliária foi inativada.
   * Super admin da plataforma (sem tenant) continua podendo entrar.
   */
  private async assertTenantAllowsAccess(
    tenantId: string | null,
    onDenied?: () => Promise<void>,
  ): Promise<void> {
    if (!tenantId) return;

    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { status: true },
    });

    if (!tenant || tenant.status !== UserStatus.ativo) {
      await onDenied?.();
      throw new ForbiddenException(
        'Esta imobiliária está inativa. O acesso foi suspenso.',
      );
    }
  }

  /** Resolve usuário por e-mail (+ tenantSlug quando o e-mail existe em vários tenants). */
  private async resolveLoginUser(
    normalizedEmail: string,
    tenantSlug?: string,
  ): Promise<User | null> {
    if (tenantSlug) {
      return this.prisma.user.findFirst({
        where: {
          email: normalizedEmail,
          OR: [
            { tenantId: null, role: Role.super_admin },
            { tenant: { slug: tenantSlug } },
          ],
        },
      });
    }

    const candidates = await this.prisma.user.findMany({
      where: { email: normalizedEmail },
      take: 5,
    });

    if (candidates.length === 0) return null;

    // Conta de plataforma tem prioridade quando o slug não foi informado.
    const platform = candidates.find(
      (user) => user.role === Role.super_admin || user.tenantId === null,
    );
    if (platform) return platform;

    if (candidates.length === 1) return candidates[0];

    throw new BadRequestException(
      'Este e-mail existe em mais de um tenant. Informe o tenantSlug no login.',
    );
  }

  async refresh(refreshToken: string): Promise<AuthTokens> {
    let payload: JwtPayload;
    try {
      payload = await this.jwt.verifyAsync<JwtPayload>(refreshToken, {
        secret: this.config.getOrThrow<string>('JWT_REFRESH_SECRET'),
      });
    } catch {
      throw new UnauthorizedException('Sessão expirada. Faça login novamente.');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
    });

    if (!user || !user.hashedRefreshToken) {
      throw new UnauthorizedException('Sessão expirada. Faça login novamente.');
    }

    if (user.status === UserStatus.inativo) {
      throw new ForbiddenException('Usuário inativo. Contate o administrador.');
    }

    await this.assertTenantAllowsAccess(user.tenantId);
    const tokenMatches = await bcrypt.compare(
      refreshToken,
      user.hashedRefreshToken,
    );

    if (!tokenMatches) {
      // Token válido na assinatura mas que não é o atual: indício de token
      // roubado ou reaproveitado. Derruba a sessão inteira por precaução.
      await this.prisma.user.update({
        where: { id: user.id },
        data: { hashedRefreshToken: null },
      });
      this.logger.warn(
        `Refresh token reutilizado para o usuário ${user.id}. Sessão encerrada.`,
      );
      throw new UnauthorizedException('Sessão inválida. Faça login novamente.');
    }

    // Rotação: cada refresh emite um par novo e invalida o anterior.
    const tokens = await this.issueTokens(user);
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        hashedRefreshToken: await bcrypt.hash(tokens.refreshToken, SALT_ROUNDS),
      },
    });
    return tokens;
  }

  async logout(userId: string): Promise<void> {
    await this.prisma.user.update({
      where: { id: userId },
      data: { hashedRefreshToken: null },
    });
    await this.presence.closeOpenSegments(userId);
  }

  /** Mantém o segmento de sessão ativo enquanto o usuário usa o CRM. */
  async heartbeat(userId: string, tenantId: string | null): Promise<void> {
    await this.presence.heartbeat(userId, tenantId);
  }

  async me(userId: string): Promise<AuthUserPayload> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        ...publicUserSelect,
        mfaDecision: true,
        totpEnabledAt: true,
        tenant: {
          select: {
            ...tenantBrandingSelect,
            status: true,
            ...tenantOzapFlagSelect,
          },
        },
      },
    });

    if (!user) {
      throw new UnauthorizedException('Usuário não encontrado.');
    }

    if (user.status === UserStatus.inativo) {
      throw new ForbiddenException('Usuário inativo. Contate o administrador.');
    }

    if (
      user.tenantId &&
      (!user.tenant || user.tenant.status !== UserStatus.ativo)
    ) {
      throw new UnauthorizedException('Sessão inválida.');
    }

    const { tenant, mfaDecision, totpEnabledAt, ...rest } = user;
    const branding = tenant ? stripTenantStatus(tenant) : null;
    return {
      ...rest,
      temVendaVinculada: await this.resolveTemVendaVinculada(rest),
      mfaDecisionPending: false,
      mfaSetupPending: false,
      tenant: branding
        ? {
            ...withOzapConnectionFlag(branding),
            modules: applyPlanoModules(branding.plano, branding.modules),
            tarefasEnabled: tenantTemTarefas(branding),
          }
        : null,
    };
  }

  /** Atualiza preferências visuais, CRECI e e-mail de avisos do próprio usuário. */
  async updateAppearance(
    userId: string,
    dto: UpdateAppearanceDto,
  ): Promise<AuthUserPayload> {
    const creci =
      dto.creci !== undefined
        ? dto.creci?.trim()
          ? dto.creci.trim()
          : null
        : undefined;
    const notifyEmail = this.requireNotifyEmail(dto.notifyEmail);
    const whatsapp =
      dto.whatsapp !== undefined
        ? dto.whatsapp?.trim()
          ? dto.whatsapp.trim()
          : null
        : undefined;

    await this.prisma.user.update({
      where: { id: userId },
      data: {
        ...(dto.corAside !== undefined && {
          corAside: normalizeCor(dto.corAside),
        }),
        ...(dto.corPrincipal !== undefined && {
          corPrincipal: normalizeCor(dto.corPrincipal),
        }),
        ...(dto.corModulo !== undefined && {
          corModulo: normalizeCor(dto.corModulo),
        }),
        ...(creci !== undefined
          ? {
              creci,
              ...(creci ? { creciStatus: CreciProcessoStatus.creci_recebido } : {}),
            }
          : {}),
        ...(notifyEmail !== undefined ? { notifyEmail } : {}),
        ...(whatsapp !== undefined ? { whatsapp } : {}),
      },
    });

    return this.me(userId);
  }

  async uploadAvatar(
    userId: string,
    rawFile: Express.Multer.File | undefined,
  ): Promise<AuthUserPayload> {
    const file = this.media.requireFile(rawFile);
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, tenantId: true },
    });
    if (!user) {
      throw new UnauthorizedException('Usuário não encontrado.');
    }

    const tenantKey = user.tenantId ?? 'platform';
    const uploaded = await this.media.uploadImage({
      buffer: file.buffer,
      mimetype: file.mimetype,
      folder: `crm/${tenantKey}/avatars`,
      publicId: user.id,
      maxWidth: 1080,
      maxHeight: 1080,
      fit: 'cover',
      minSide: 256,
    });

    await this.prisma.user.update({
      where: { id: userId },
      data: { avatar: uploaded.url },
    });
    return this.me(userId);
  }

  async removeAvatar(userId: string): Promise<AuthUserPayload> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, tenantId: true, avatar: true },
    });
    if (!user) {
      throw new UnauthorizedException('Usuário não encontrado.');
    }

    const tenantKey = user.tenantId ?? 'platform';
    await this.media.destroy(`crm/${tenantKey}/avatars/${user.id}`);
    await this.prisma.user.update({
      where: { id: userId },
      data: { avatar: null },
    });
    return this.me(userId);
  }

  private requireNotifyEmail(
    value: string | null | undefined,
  ): string | null | undefined {
    const parsed = parseOptionalNotifyEmail(value);
    if (parsed && !isDeliverableEmail(parsed)) {
      throw new BadRequestException('Informe um e-mail de avisos válido.');
    }
    return parsed;
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new UnauthorizedException('Usuário não encontrado.');
    }

    const current = normalizePasswordPlain(currentPassword) ?? currentPassword;
    const next = normalizePasswordPlain(newPassword) ?? newPassword;

    const matches = await bcrypt.compare(current, user.password);
    if (!matches) {
      throw new UnauthorizedException('Senha atual incorreta.');
    }

    if (await bcrypt.compare(next, user.password)) {
      throw new UnauthorizedException(
        'A nova senha deve ser diferente da atual.',
      );
    }

    // Trocar a senha derruba as sessões abertas em outros dispositivos.
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        password: await bcrypt.hash(next, SALT_ROUNDS),
        hashedRefreshToken: null,
        failedLoginAttempts: 0,
        lockedUntil: null,
        passwordResetToken: null,
        passwordResetExpires: null,
      },
    });
  }

  /**
   * Gera um token de recuperação de senha. A resposta é sempre a mesma,
   * exista o e-mail ou não, para não expor a base de usuários.
   * Em dev o token também volta na resposta, para testes locais.
   */
  async forgotPassword(email: string): Promise<{ resetToken?: string }> {
    const normalized = email.toLowerCase().trim();
    const users = await this.prisma.user.findMany({
      where: { email: normalized, status: UserStatus.ativo },
      take: 2,
    });

    // Ambíguo ou inexistente: mesma resposta genérica.
    if (users.length !== 1) {
      return {};
    }
    const user = users[0];

    const rawToken = randomBytes(32).toString('hex');
    const hashedToken = createHash('sha256').update(rawToken).digest('hex');

    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        passwordResetToken: hashedToken,
        passwordResetExpires: new Date(Date.now() + PASSWORD_RESET_TTL_MS),
      },
    });

    await this.accountMail.sendForgotPassword({
      name: user.name,
      email: user.email,
      notifyEmail: user.notifyEmail,
      token: rawToken,
    });

    const isProd = this.config.get<string>('NODE_ENV') === 'production';
    return isProd ? {} : { resetToken: rawToken };
  }

  async resetPassword(rawToken: string, newPassword: string): Promise<void> {
    const hashedToken = createHash('sha256').update(rawToken).digest('hex');

    const user = await this.prisma.user.findFirst({
      where: {
        passwordResetToken: hashedToken,
        passwordResetExpires: { gt: new Date() },
      },
    });

    // Comparação em tempo constante evita descobrir o token por latência.
    if (!user || !this.tokensMatch(user.passwordResetToken, hashedToken)) {
      throw new UnauthorizedException('Token inválido ou expirado.');
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        password: await bcrypt.hash(newPassword, SALT_ROUNDS),
        passwordResetToken: null,
        passwordResetExpires: null,
        hashedRefreshToken: null,
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
    });
  }

  /**
   * Bloqueio por e-mail, exista a conta ou não.
   * 5 falhas em 15 minutos, ou 15 falhas em 24 horas (12 horas parado).
   */
  private async lockoutWaitMinutesFor(email: string): Promise<number | null> {
    const since = new Date(
      Date.now() - DAILY_FAILURE_WINDOW_MS - DAILY_LOCKOUT_DURATION_MS,
    );
    const failures = await this.prisma.loginAttempt.findMany({
      where: {
        email,
        success: false,
        reason: { not: 'conta_bloqueada' },
        createdAt: { gte: since },
      },
      orderBy: { createdAt: 'asc' },
      select: { createdAt: true },
    });
    return lockoutWaitMinutes(
      failures.map((row) => row.createdAt),
    );
  }

  private async registerFailure(
    user: User | null,
    email: string,
    context: RequestContext,
    reason: LoginFailureReason,
  ): Promise<void> {
    await this.recordAttempt(email, false, context, reason);

    if (!user) return;

    const attempts = user.failedLoginAttempts + 1;
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginAttempts: attempts,
        lockedUntil:
          attempts >= MAX_FAILED_LOGIN_ATTEMPTS
            ? new Date(Date.now() + LOCKOUT_DURATION_MS)
            : user.lockedUntil,
      },
    });
  }

  private async recordAttempt(
    email: string,
    success: boolean,
    context: RequestContext,
    reason?: LoginFailureReason,
  ): Promise<void> {
    try {
      await this.prisma.loginAttempt.create({
        data: {
          email,
          success,
          reason,
          ip: context.ip,
          // Trunca para não permitir inflar a tabela via header gigante.
          userAgent: context.userAgent?.slice(0, 255),
        },
      });
    } catch (error) {
      // Auditoria nunca deve derrubar o login.
      this.logger.error('Falha ao registrar tentativa de login', error);
    }
  }

  private tokensMatch(stored: string | null, provided: string): boolean {
    if (!stored) return false;
    const a = Buffer.from(stored);
    const b = Buffer.from(provided);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  private async issueTokens(user: User): Promise<AuthTokens> {
    const payload: JwtPayload = {
      sub: user.id,
      email: user.email,
      role: user.role as Role,
      name: user.name,
      tenantId: user.tenantId,
      financeiroPerms: {
        view: user.financeiroCanView !== false,
        create: user.financeiroCanCreate !== false,
        edit: user.financeiroCanEdit !== false,
        delete: user.financeiroCanDelete !== false,
      },
      permissions: sanitizeUserPermissions(user.permissions),
    };

    const accessExpiresIn = this.config.get<string>(
      'JWT_ACCESS_EXPIRES_IN',
      '15m',
    );
    const refreshExpiresIn = this.config.get<string>(
      'JWT_REFRESH_EXPIRES_IN',
      '7d',
    );

    const [accessToken, refreshToken] = await Promise.all([
      this.jwt.signAsync(payload, {
        secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
        expiresIn: accessExpiresIn as unknown as number,
      }),
      this.jwt.signAsync(payload, {
        secret: this.config.getOrThrow<string>('JWT_REFRESH_SECRET'),
        expiresIn: refreshExpiresIn as unknown as number,
      }),
    ]);

    return { accessToken, refreshToken };
  }

  private async toPublicUser(user: User): Promise<AuthUserPayload> {
    const tenant = user.tenantId
      ? await this.prisma.tenant.findUnique({
          where: { id: user.tenantId },
          select: { ...tenantBrandingSelect, ...tenantOzapFlagSelect },
        })
      : null;

    return {
      id: user.id,
      tenantId: user.tenantId,
      name: user.name,
      email: user.email,
      notifyEmail: user.notifyEmail,
      phone: user.phone,
      whatsapp: user.whatsapp,
      dataNascimento: user.dataNascimento,
      cargo: user.cargo,
      creci: user.creci,
      comissaoPercentual: user.comissaoPercentual,
      codigo: user.codigo,
      cpf: user.cpf,
      rg: user.rg,
      endereco: user.endereco,
      cep: user.cep,
      creciStatus: user.creciStatus,
      cor: user.cor,
      corAside: user.corAside,
      corPrincipal: user.corPrincipal,
      corModulo: user.corModulo,
      role: user.role,
      financeiroCanView: user.financeiroCanView,
      financeiroCanCreate: user.financeiroCanCreate,
      financeiroCanEdit: user.financeiroCanEdit,
      financeiroCanDelete: user.financeiroCanDelete,
      permissions: sanitizeUserPermissions(user.permissions),
      status: user.status,
      avatar: user.avatar,
      lastLoginAt: user.lastLoginAt,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      temVendaVinculada: await this.resolveTemVendaVinculada(user),
      mfaDecisionPending: false,
      mfaSetupPending: false,
      tenant: tenant
        ? {
            ...withOzapConnectionFlag(tenant),
            modules: applyPlanoModules(tenant.plano, tenant.modules),
            tarefasEnabled: tenantTemTarefas(tenant),
          }
        : null,
    };
  }

  private async resolveTemVendaVinculada(user: {
    id: string;
    role: Role;
    tenantId: string | null;
  }) {
    if (!isCorretorLike(user.role) || !user.tenantId) return true;
    return corretorTemVendaVinculada(this.prisma, {
      tenantId: user.tenantId,
      userId: user.id,
    });
  }
}
