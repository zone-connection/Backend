import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Role } from '@prisma/client';
import type { Request } from 'express';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { PrismaService } from '../prisma/prisma.service';
import { MetaGraphApiService } from './meta-graph-api.service';
import {
  decryptPageAccessToken,
  encryptSecret,
  metaTokenKey,
} from './meta-token.crypto';
import {
  frontendMetaOAuthReturnUrl,
  metaOAuthConfigured,
  parseMetaAllowedRedirectUris,
  pickMetaRedirectUri,
  resolveMetaAppId,
} from './meta-oauth.util';
import { requireTenantId } from '../common/utils/tenant';
import { SaveMetaFormDestinosDto } from './dto/save-meta-form-destinos.dto';
import { SaveMetaRhFormsDto } from './dto/save-meta-rh-forms.dto';

const SCOPES = [
  'pages_show_list',
  'pages_read_engagement',
  'pages_manage_metadata',
  'pages_manage_ads',
  'leads_retrieval',
  'ads_read',
  'business_management',
].join(',');

const STATE_TYP = 'meta-oauth';
const PENDING_TTL_MS = 15 * 60 * 1000;

type OAuthState = {
  sub: string;
  tenantId: string;
  redirectUri: string;
  typ: string;
};

type PendingSession = {
  userAccessToken: string;
  tenantId: string;
  userId: string;
  expiresAt: number;
};

@Injectable()
export class MetaOAuthService {
  private readonly logger = new Logger(MetaOAuthService.name);
  private readonly pending = new Map<string, PendingSession>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly jwt: JwtService,
    private readonly graphApi: MetaGraphApiService,
  ) {}

  isConfigured() {
    return metaOAuthConfigured(this.config);
  }

  async status(user: AuthenticatedUser) {
    if (!this.isConfigured()) {
      return {
        configured: false,
        connected: false,
        pageName: null as string | null,
        pageId: null as string | null,
        adAccountName: null as string | null,
      };
    }
    const tenantId = requireTenantId(user);
    const row = await this.prisma.tenantMetaConnection.findFirst({
      where: { tenantId, ativo: true },
      orderBy: { updatedAt: 'desc' },
      select: {
        pageId: true,
        pageName: true,
        adAccountName: true,
      },
    });
    return {
      configured: true,
      connected: Boolean(row),
      pageName: row?.pageName ?? null,
      pageId: row?.pageId ?? null,
      adAccountName: row?.adAccountName ?? null,
    };
  }

  buildAuthorizeUrl(
    user: AuthenticatedUser,
    req: Request,
    returnOrigin?: string,
  ) {
    this.assertConfigured();
    this.assertCanManage(user);
    const tenantId = requireTenantId(user);
    const allowed = parseMetaAllowedRedirectUris(this.config);
    const redirectUri = pickMetaRedirectUri(req, allowed, returnOrigin);
    const state = this.jwt.sign(
      {
        sub: user.id,
        tenantId,
        redirectUri,
        typ: STATE_TYP,
      } satisfies OAuthState,
      {
        secret: this.config.get<string>('JWT_ACCESS_SECRET'),
        expiresIn: '10m',
      },
    );
    const version =
      this.config.get<string>('META_GRAPH_API_VERSION') ?? 'v22.0';
    const params = new URLSearchParams({
      client_id: this.appId(),
      redirect_uri: redirectUri,
      response_type: 'code',
      state,
    });
    const configId = this.config.get<string>('META_LOGIN_CONFIG_ID')?.trim();
    // Facebook Login for Business: config_id define permissões e o seletor de
    // Páginas. Mandar `scope` no mesmo dialog volta para o login de perfil
    // (sem target_ids) — exatamente o que o Emerson vê na Meta.
    if (configId) {
      params.set('config_id', configId);
    } else {
      params.set('scope', SCOPES);
      params.set('auth_type', 'rerequest');
    }
    return `https://www.facebook.com/${version}/dialog/oauth?${params.toString()}`;
  }

  async handleCallback(query: {
    code?: string;
    state?: string;
    error?: string;
  }): Promise<string> {
    let redirectUri = parseMetaAllowedRedirectUris(this.config)[0];
    try {
      if (!query.state) {
        return frontendMetaOAuthReturnUrl(redirectUri ?? 'http://localhost', 'error');
      }
      const payload = this.jwt.verify<OAuthState>(query.state, {
        secret: this.config.get<string>('JWT_ACCESS_SECRET'),
      });
      if (
        payload.typ !== STATE_TYP ||
        !payload.sub ||
        !payload.tenantId ||
        !payload.redirectUri
      ) {
        return frontendMetaOAuthReturnUrl(redirectUri ?? payload.redirectUri, 'error');
      }
      redirectUri = payload.redirectUri;
      if (query.error === 'access_denied') {
        return frontendMetaOAuthReturnUrl(redirectUri, 'denied');
      }
      if (!query.code) {
        return frontendMetaOAuthReturnUrl(redirectUri, 'error');
      }

      const shortLived = await this.graphApi.exchangeCodeForUserToken(
        query.code,
        payload.redirectUri,
      );
      let userAccessToken = shortLived.accessToken;
      try {
        const longLived = await this.graphApi.exchangeLongLivedUserToken(
          shortLived.accessToken,
        );
        userAccessToken = longLived.accessToken;
      } catch (err) {
        this.logger.warn(
          `Token longo Meta falhou, usando o curto: ${err instanceof Error ? err.message : err}`,
        );
      }
      await this.savePending({
        userAccessToken,
        tenantId: payload.tenantId,
        userId: payload.sub,
        expiresAt: Date.now() + PENDING_TTL_MS,
      });
      return frontendMetaOAuthReturnUrl(redirectUri, 'select');
    } catch (err) {
      this.logger.warn(
        `OAuth Meta callback falhou: ${err instanceof Error ? err.message : err}`,
      );
      return frontendMetaOAuthReturnUrl(
        redirectUri ?? 'http://localhost:8080/api/integrations/meta/callback',
        'error',
      );
    }
  }

  async listAssets(user: AuthenticatedUser) {
    this.assertConfigured();
    this.assertCanManage(user);
    const tenantId = requireTenantId(user);
    const session = await this.requirePending(tenantId, user.id);
    const [pages, adAccounts] = await Promise.all([
      this.graphApi.listUserPages(session.userAccessToken),
      this.graphApi.listAdAccounts(session.userAccessToken).catch((err) => {
        this.logger.warn(
          `Listar ad accounts falhou: ${err instanceof Error ? err.message : err}`,
        );
        return [];
      }),
    ]);
    this.logger.log(
      `Assets Meta tenant=${tenantId} pages=${pages.length} adAccounts=${adAccounts.length}`,
    );
    return {
      pages: pages.map((page) => ({ id: page.id, name: page.name })),
      adAccounts,
    };
  }

  async complete(
    user: AuthenticatedUser,
    dto: { pageId: string; adAccountId?: string },
  ) {
    this.assertConfigured();
    this.assertCanManage(user);
    const tenantId = requireTenantId(user);
    const session = await this.requirePending(tenantId, user.id);
    const pageId = dto.pageId.trim();
    const pages = await this.graphApi.listUserPages(session.userAccessToken);
    const wanted = this.graphApi.parsePageId(pageId);
    let page = pages.find(
      (item) => item.id === pageId || item.id === wanted,
    );
    if (!page?.access_token) {
      const resolved = await this.graphApi.resolvePage(
        session.userAccessToken,
        pageId,
      );
      if (resolved) page = resolved;
    }
    if (!page) {
      throw new BadRequestException(
        'Esta Página não está entre as que você autorizou no Facebook. Conecte de novo e marque a Página na Meta, ou cole o ID numérico da Fan Page.',
      );
    }
    if (!page.access_token) {
      throw new BadRequestException(
        'A Meta autorizou a Página, mas não devolveu o token. Conecte de novo e marque a Página na lista.',
      );
    }

    const taken = await this.prisma.tenantMetaConnection.findUnique({
      where: { pageId },
      select: { tenantId: true, id: true },
    });
    if (taken && taken.tenantId !== tenantId) {
      throw new ConflictException(
        'Esta Página do Facebook já está conectada em outra imobiliária.',
      );
    }

    let adAccountName: string | null = null;
    const adAccountId = dto.adAccountId?.trim() || null;
    if (adAccountId) {
      const accounts = await this.graphApi
        .listAdAccounts(session.userAccessToken)
        .catch((): Array<{ id: string; name: string }> => []);
      const account = accounts.find((item) => item.id === adAccountId);
      adAccountName = account?.name ?? adAccountId;
    }

    try {
      await this.graphApi.subscribePageLeadgen(page.id, page.access_token);
    } catch (err) {
      this.logger.warn(
        `Inscrição leadgen falhou page_id=${page.id}: ${err instanceof Error ? err.message : err}`,
      );
    }

    const key = metaTokenKey(this.config);
    const pageAccessToken = encryptSecret(page.access_token, key);
    const existing = taken
      ? { id: taken.id }
      : await this.prisma.tenantMetaConnection.findFirst({
          where: { tenantId },
          select: { id: true },
        });

    if (existing) {
      await this.prisma.tenantMetaConnection.update({
        where: { id: existing.id },
        data: {
          pageId: page.id,
          pageAccessToken,
          pageName: page.name,
          adAccountId,
          adAccountName,
          connectedByUserId: user.id,
          ativo: true,
        },
      });
    } else {
      await this.prisma.tenantMetaConnection.create({
        data: {
          tenantId,
          pageId: page.id,
          pageAccessToken,
          pageName: page.name,
          adAccountId,
          adAccountName,
          connectedByUserId: user.id,
          ativo: true,
        },
      });
    }

    await this.clearPending(tenantId, user.id);
    return this.status(user);
  }

  async listForms(user: AuthenticatedUser) {
    this.assertCanManage(user);
    const tenantId = requireTenantId(user);
    const connection = await this.prisma.tenantMetaConnection.findFirst({
      where: { tenantId, ativo: true },
      orderBy: { updatedAt: 'desc' },
      select: { pageId: true, pageAccessToken: true },
    });
    if (!connection) {
      throw new BadRequestException('Conecte o Facebook antes de listar os formulários.');
    }
    const token = decryptPageAccessToken(
      connection.pageAccessToken,
      metaTokenKey(this.config),
    );
    const forms = await this.graphApi.listLeadgenForms(connection.pageId, token);
    const marcados = await this.prisma.tenantMetaRhForm.findMany({
      where: { tenantId, pageId: connection.pageId },
      select: { formId: true },
    });
    let equipes: Array<{
      formId: string;
      equipeId: string;
      equipe: { name: string; status: string };
    }> = [];
    try {
      equipes = await this.prisma.tenantMetaFormEquipe.findMany({
        where: { tenantId, pageId: connection.pageId },
        select: {
          formId: true,
          equipeId: true,
          equipe: { select: { name: true, status: true } },
        },
      });
    } catch (error) {
      this.logger.warn(
        `Destinos de equipe dos formulários Meta indisponíveis: ${
          error instanceof Error ? error.message : 'erro'
        }`,
      );
    }
    const rhIds = new Set(marcados.map((row) => row.formId));
    const equipePorForm = new Map(
      equipes
        .filter((row) => row.equipe.status === 'ativo')
        .map((row) => [row.formId, row]),
    );
    return forms.map((form) => {
      const equipe = equipePorForm.get(form.id);
      const destino = rhIds.has(form.id)
        ? ('rh' as const)
        : equipe
          ? ('equipe' as const)
          : ('comercial' as const);
      return {
        id: form.id,
        name: form.name?.trim() || form.id,
        status: form.status ?? null,
        destino,
        equipeId: destino === 'equipe' ? equipe?.equipeId ?? null : null,
        equipeNome: destino === 'equipe' ? equipe?.equipe.name ?? null : null,
      };
    });
  }

  async saveFormDestinos(user: AuthenticatedUser, dto: SaveMetaFormDestinosDto) {
    this.assertCanManage(user);
    const tenantId = requireTenantId(user);
    const connection = await this.prisma.tenantMetaConnection.findFirst({
      where: { tenantId, ativo: true },
      orderBy: { updatedAt: 'desc' },
      select: { pageId: true },
    });
    if (!connection) {
      throw new BadRequestException('Conecte o Facebook antes de definir o destino dos formulários.');
    }

    const rh = new Map<string, string>();
    const equipes = new Map<string, { formName: string; equipeId: string }>();
    for (const item of dto.forms ?? []) {
      const formId = item.formId.trim();
      if (!formId) continue;
      const formName = item.formName?.trim() || '';
      if (item.destino === 'rh') {
        rh.set(formId, formName);
        equipes.delete(formId);
        continue;
      }
      if (item.destino === 'equipe') {
        const equipeId = item.equipeId?.trim();
        if (!equipeId) {
          throw new BadRequestException('Escolha a equipe do formulário.');
        }
        equipes.set(formId, { formName, equipeId });
        rh.delete(formId);
      }
    }

    const equipeIds = [...new Set([...equipes.values()].map((item) => item.equipeId))];
    if (equipeIds.length) {
      const ativas = await this.prisma.equipe.findMany({
        where: { tenantId, id: { in: equipeIds }, status: 'ativo' },
        select: { id: true },
      });
      if (ativas.length !== equipeIds.length) {
        throw new BadRequestException('Uma das equipes escolhidas não está ativa.');
      }
    }

    await this.prisma.$transaction([
      this.prisma.tenantMetaRhForm.deleteMany({
        where: { tenantId, pageId: connection.pageId },
      }),
      this.prisma.tenantMetaFormEquipe.deleteMany({
        where: { tenantId, pageId: connection.pageId },
      }),
      ...(rh.size
        ? [
            this.prisma.tenantMetaRhForm.createMany({
              data: [...rh.entries()].map(([formId, formName]) => ({
                tenantId,
                pageId: connection.pageId,
                formId,
                formName,
              })),
            }),
          ]
        : []),
      ...(equipes.size
        ? [
            this.prisma.tenantMetaFormEquipe.createMany({
              data: [...equipes.entries()].map(([formId, item]) => ({
                tenantId,
                pageId: connection.pageId,
                formId,
                formName: item.formName,
                equipeId: item.equipeId,
              })),
            }),
          ]
        : []),
    ]);
    return this.listForms(user);
  }

  async saveRhForms(user: AuthenticatedUser, dto: SaveMetaRhFormsDto) {
    this.assertCanManage(user);
    const tenantId = requireTenantId(user);
    const connection = await this.prisma.tenantMetaConnection.findFirst({
      where: { tenantId, ativo: true },
      orderBy: { updatedAt: 'desc' },
      select: { pageId: true },
    });
    if (!connection) {
      throw new BadRequestException('Conecte o Facebook antes de marcar os formulários.');
    }
    const unicos = new Map<string, string>();
    for (const item of dto.forms ?? []) {
      const formId = item.formId.trim();
      if (!formId) continue;
      unicos.set(formId, item.formName?.trim() || '');
    }
    await this.prisma.$transaction([
      this.prisma.tenantMetaRhForm.deleteMany({
        where: { tenantId, pageId: connection.pageId },
      }),
      ...(unicos.size
        ? [
            this.prisma.tenantMetaFormEquipe.deleteMany({
              where: {
                tenantId,
                pageId: connection.pageId,
                formId: { in: [...unicos.keys()] },
              },
            }),
            this.prisma.tenantMetaRhForm.createMany({
              data: [...unicos.entries()].map(([formId, formName]) => ({
                tenantId,
                pageId: connection.pageId,
                formId,
                formName,
              })),
            }),
          ]
        : []),
    ]);
    return this.listForms(user);
  }

  async disconnect(user: AuthenticatedUser) {
    this.assertCanManage(user);
    const tenantId = requireTenantId(user);
    const rows = await this.prisma.tenantMetaConnection.findMany({
      where: { tenantId },
    });
    const key = metaTokenKey(this.config);
    for (const row of rows) {
      const token = decryptPageAccessToken(row.pageAccessToken, key);
      await this.graphApi.unsubscribePageApp(row.pageId, token);
    }
    await this.prisma.tenantMetaRhForm.deleteMany({ where: { tenantId } });
    await this.prisma.tenantMetaFormEquipe.deleteMany({ where: { tenantId } });
    await this.prisma.tenantMetaConnection.deleteMany({ where: { tenantId } });
    await this.clearPending(tenantId, user.id);
    return { ok: true };
  }

  private async savePending(session: PendingSession) {
    this.pending.set(this.pendingKey(session.tenantId, session.userId), session);
    const key = metaTokenKey(this.config);
    try {
      await this.prisma.tenantMetaOAuthPending.upsert({
        where: {
          tenantId_userId: {
            tenantId: session.tenantId,
            userId: session.userId,
          },
        },
        create: {
          tenantId: session.tenantId,
          userId: session.userId,
          userAccessToken: encryptSecret(session.userAccessToken, key),
          expiresAt: new Date(session.expiresAt),
        },
        update: {
          userAccessToken: encryptSecret(session.userAccessToken, key),
          expiresAt: new Date(session.expiresAt),
        },
      });
    } catch (err) {
      this.logger.warn(
        `Não gravou sessão Meta pendente no banco: ${err instanceof Error ? err.message : err}`,
      );
    }
  }

  private async clearPending(tenantId: string, userId: string) {
    this.pending.delete(this.pendingKey(tenantId, userId));
    await this.prisma.tenantMetaOAuthPending
      .deleteMany({ where: { tenantId, userId } })
      .catch(() => undefined);
  }

  private async requirePending(
    tenantId: string,
    userId: string,
  ): Promise<PendingSession> {
    const key = this.pendingKey(tenantId, userId);
    const memory = this.pending.get(key);
    if (memory && memory.expiresAt >= Date.now()) return memory;
    this.pending.delete(key);

    const row = await this.prisma.tenantMetaOAuthPending.findUnique({
      where: { tenantId_userId: { tenantId, userId } },
    });
    if (!row || row.expiresAt.getTime() < Date.now()) {
      if (row) {
        await this.prisma.tenantMetaOAuthPending
          .delete({ where: { id: row.id } })
          .catch(() => undefined);
      }
      throw new BadRequestException(
        'A autorização do Facebook expirou. Clique em Conectar Facebook de novo.',
      );
    }
    const session: PendingSession = {
      userAccessToken: decryptPageAccessToken(
        row.userAccessToken,
        metaTokenKey(this.config),
      ),
      tenantId,
      userId,
      expiresAt: row.expiresAt.getTime(),
    };
    this.pending.set(key, session);
    return session;
  }

  private pendingKey(tenantId: string, userId: string) {
    return `${tenantId}:${userId}`;
  }

  private assertCanManage(user: AuthenticatedUser) {
    if (
      user.role !== Role.admin &&
      user.role !== Role.gerente &&
      user.role !== Role.super_admin
    ) {
      throw new ForbiddenException(
        'Apenas admin, gerente ou super admin pode conectar o Facebook.',
      );
    }
  }

  private assertConfigured() {
    if (!this.isConfigured()) {
      const hasSecret = Boolean(
        this.config.get<string>('META_APP_SECRET')?.trim(),
      );
      throw new ServiceUnavailableException(
        hasSecret
          ? 'A integração Facebook não está disponível neste ambiente.'
          : 'A API deste ambiente não tem META_APP_SECRET. No Dokploy da API de produção, cole a chave do app Meta (Configurações do app → Segredo do aplicativo) e faça redeploy.',
      );
    }
  }

  private appId() {
    return resolveMetaAppId(this.config);
  }
}
