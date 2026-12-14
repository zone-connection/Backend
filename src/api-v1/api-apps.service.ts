import { randomBytes } from 'crypto';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  ApiAplicacaoStatus,
  ApiAutorizacaoStatus,
  Prisma,
  Role,
  UserStatus,
} from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { SALT_ROUNDS } from '../config/security.constants';
import { PrismaService } from '../prisma/prisma.service';
import { nextUserCodigo } from '../common/utils/user-codigo';
import { assertScopes, type ApiScope } from './api-scopes';
import { API_TECNICO_NOME, emailTecnico } from './api-tecnico';
import { generateClientId, generateClientSecret } from './api-token';
@Injectable()
export class ApiAppsService {
  private readonly logger = new Logger(ApiAppsService.name);

  constructor(private readonly prisma: PrismaService) {}

  async listar() {
    const apps = await this.prisma.apiAplicacao.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        nome: true,
        descricao: true,
        status: true,
        clientId: true,
        createdAt: true,
      },
    });
    const ids = apps.map((app) => app.id);
    const [autorizacoes, webhooks] = await Promise.all([
      this.autorizacoesDas(ids),
      this.webhooksDas(ids),
    ]);
    return apps.map((app) => ({
      ...app,
      autorizacoes: autorizacoes.get(app.id) ?? [],
      webhooks: webhooks.get(app.id) ?? [],
    }));
  }

  private async autorizacoesDas(ids: string[]) {
    const mapa = new Map<
      string,
      Array<{
        id: string;
        tenantId: string;
        scopes: string[];
        status: ApiAutorizacaoStatus;
        tenant: { name: string; slug: string };
      }>
    >();
    if (ids.length === 0) return mapa;
    try {
      const linhas = await this.prisma.apiAutorizacao.findMany({
        where: { aplicacaoId: { in: ids } },
        select: {
          id: true,
          aplicacaoId: true,
          tenantId: true,
          scopes: true,
          status: true,
          tenant: { select: { name: true, slug: true } },
        },
      });
      for (const linha of linhas) {
        const lista = mapa.get(linha.aplicacaoId) ?? [];
        lista.push({
          id: linha.id,
          tenantId: linha.tenantId,
          scopes: linha.scopes,
          status: linha.status,
          tenant: linha.tenant,
        });
        mapa.set(linha.aplicacaoId, lista);
      }
    } catch (error) {
      this.logger.error(
        `Autorizações das aplicações indisponíveis: ${error instanceof Error ? error.message : error}`,
      );
    }
    return mapa;
  }

  private async webhooksDas(ids: string[]) {
    const mapa = new Map<
      string,
      Array<{
        id: string;
        url: string;
        eventos: string[];
        ativo: boolean;
        createdAt: Date;
      }>
    >();
    if (ids.length === 0) return mapa;
    try {
      const linhas = await this.prisma.apiWebhookDestino.findMany({
        where: { aplicacaoId: { in: ids } },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          aplicacaoId: true,
          url: true,
          eventos: true,
          ativo: true,
          createdAt: true,
        },
      });
      for (const linha of linhas) {
        const lista = mapa.get(linha.aplicacaoId) ?? [];
        lista.push({
          id: linha.id,
          url: linha.url,
          eventos: linha.eventos,
          ativo: linha.ativo,
          createdAt: linha.createdAt,
        });
        mapa.set(linha.aplicacaoId, lista);
      }
    } catch (error) {
      this.logger.error(
        `Webhooks das aplicações indisponíveis: ${error instanceof Error ? error.message : error}`,
      );
    }
    return mapa;
  }

  async tenantAtivo(aplicacaoId: string) {
    const app = await this.prisma.apiAplicacao.findUnique({
      where: { id: aplicacaoId },
      select: {
        id: true,
        autorizacoes: {
          where: { status: ApiAutorizacaoStatus.ativa },
          select: { tenantId: true },
          take: 1,
        },
      },
    });
    if (!app) throw new NotFoundException('Aplicação não encontrada.');
    const tenantId = app.autorizacoes[0]?.tenantId;
    if (!tenantId) {
      throw new BadRequestException('Aplicação sem imobiliária ativa.');
    }
    return { aplicacaoId: app.id, tenantId };
  }

  async criar(input: {
    nome: string;
    descricao?: string;
    tenantId: string;
    scopes: string[];
  }) {
    const scopes = this.scopesOrThrow(input.scopes);
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: input.tenantId },
      select: { id: true },
    });
    if (!tenant) throw new NotFoundException('Imobiliária não encontrada.');
    const secret = generateClientSecret();
    const dados = {
      nome: input.nome.trim(),
      descricao: input.descricao?.trim() ?? '',
      clientId: generateClientId(),
      segredoHash: await bcrypt.hash(secret, SALT_ROUNDS),
      tenantId: input.tenantId,
      scopes,
    };
    const created = await this.transacionar(input.tenantId, (tx) =>
      this.autorizarAplicacao(tx, dados),
    );
    return { ...created, clientSecret: secret };
  }

  async rotacionar(aplicacaoId: string) {
    const app = await this.prisma.apiAplicacao.findUnique({
      where: { id: aplicacaoId },
      select: { id: true, status: true },
    });
    if (!app) throw new NotFoundException('Aplicação não encontrada.');
    if (app.status !== ApiAplicacaoStatus.ativa) {
      throw new BadRequestException('Aplicação inativa.');
    }
    const secret = generateClientSecret();
    await this.prisma.apiAplicacao.update({
      where: { id: aplicacaoId },
      data: {
        segredoHash: await bcrypt.hash(secret, SALT_ROUNDS),
        credencialVersao: { increment: 1 },
      },
    });
    return { aplicacaoId, clientSecret: secret };
  }

  async revogarAplicacao(aplicacaoId: string) {
    const app = await this.prisma.apiAplicacao.findUnique({
      where: { id: aplicacaoId },
      select: { id: true },
    });
    if (!app) throw new NotFoundException('Aplicação não encontrada.');
    await this.prisma.apiAplicacao.update({
      where: { id: aplicacaoId },
      data: { status: ApiAplicacaoStatus.inativa },
    });
    return { aplicacaoId, status: ApiAplicacaoStatus.inativa };
  }

  async conceder(input: {
    aplicacaoId: string;
    tenantId: string;
    scopes: string[];
  }) {
    const scopes = this.scopesOrThrow(input.scopes);
    const app = await this.prisma.apiAplicacao.findUnique({
      where: { id: input.aplicacaoId },
      select: { id: true },
    });
    if (!app) throw new NotFoundException('Aplicação não encontrada.');
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: input.tenantId },
      select: { id: true },
    });
    if (!tenant) throw new NotFoundException('Imobiliária não encontrada.');
    return this.transacionar(input.tenantId, (tx) =>
      this.autorizar(tx, input.aplicacaoId, input.tenantId, scopes),
    );
  }

  /**
   * Uma transação por autorização. Se outra autorização do mesmo Tenant
   * criar o usuário técnico no mesmo instante, esta transação é desfeita
   * e a autorização é gravada de novo, reutilizando o usuário já existente.
   */
  private async transacionar<T>(
    tenantId: string,
    gravar: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    try {
      return await this.prisma.$transaction(gravar);
    } catch (err) {
      if (!conflitoEmail(err)) throw err;
      const existente = await this.prisma.user.findFirst({
        where: { email: emailTecnico(tenantId), tenantId },
        select: { id: true },
      });
      if (!existente) throw err;
      return this.prisma.$transaction(gravar);
    }
  }

  private async autorizarAplicacao(
    tx: Prisma.TransactionClient,
    dados: {
      nome: string;
      descricao: string;
      clientId: string;
      segredoHash: string;
      tenantId: string;
      scopes: ApiScope[];
    },
  ) {
    await this.garantirTecnico(tx, dados.tenantId);
    return tx.apiAplicacao.create({
      data: {
        nome: dados.nome,
        descricao: dados.descricao,
        clientId: dados.clientId,
        segredoHash: dados.segredoHash,
        autorizacoes: {
          create: {
            tenantId: dados.tenantId,
            scopes: dados.scopes,
            status: ApiAutorizacaoStatus.ativa,
          },
        },
      },
      select: { id: true, nome: true, clientId: true, status: true },
    });
  }

  private async autorizar(
    tx: Prisma.TransactionClient,
    aplicacaoId: string,
    tenantId: string,
    scopes: ApiScope[],
  ) {
    await this.garantirTecnico(tx, tenantId);
    return tx.apiAutorizacao.upsert({
      where: { aplicacaoId_tenantId: { aplicacaoId, tenantId } },
      create: {
        aplicacaoId,
        tenantId,
        scopes,
        status: ApiAutorizacaoStatus.ativa,
      },
      update: {
        scopes,
        status: ApiAutorizacaoStatus.ativa,
        revokedAt: null,
      },
      select: { id: true, tenantId: true, scopes: true, status: true },
    });
  }

  private async garantirTecnico(tx: Prisma.TransactionClient, tenantId: string) {
    const email = emailTecnico(tenantId);
    const existente = await tx.user.findFirst({
      where: { tenantId, email },
      select: { id: true },
    });
    if (existente) return existente;
    const senha = randomBytes(32).toString('base64url');
    return tx.user.create({
      data: {
        tenantId,
        name: API_TECNICO_NOME,
        email,
        password: await bcrypt.hash(senha, SALT_ROUNDS),
        role: Role.assistente,
        codigo: await nextUserCodigo(tx, tenantId),
        status: UserStatus.ativo,
        permissions: {},
      },
      select: { id: true },
    });
  }

  async revogarAutorizacao(autorizacaoId: string) {
    const grant = await this.prisma.apiAutorizacao.findUnique({
      where: { id: autorizacaoId },
      select: { id: true },
    });
    if (!grant) throw new NotFoundException('Autorização não encontrada.');
    await this.prisma.apiAutorizacao.update({
      where: { id: autorizacaoId },
      data: { status: ApiAutorizacaoStatus.revogada, revokedAt: new Date() },
    });
    return { autorizacaoId, status: ApiAutorizacaoStatus.revogada };
  }

  private scopesOrThrow(scopes: string[]): ApiScope[] {
    try {
      return assertScopes(scopes);
    } catch (err) {
      throw new BadRequestException(
        err instanceof Error ? err.message : 'Escopo inválido.',
      );
    }
  }
}

function conflitoEmail(err: unknown): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError)) return false;
  if (err.code !== 'P2002') return false;
  const target = err.meta?.target;
  const texto = Array.isArray(target) ? target.join(',') : String(target ?? '');
  return texto.toLowerCase().includes('email');
}
