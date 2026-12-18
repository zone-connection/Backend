import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { nextConstrutoraCodigo } from '../common/utils/construtora-codigo';
import { serializeStoredImages, type StoredImage } from '../media/stored-image';
import {
  catalogoFromTipologias,
  aplicarValorM2NaVitrine,
  normalizeEmpreendimentoVitrine,
} from '../empreendimentos/empreendimento-vitrine';
import { OruloApiClient, OruloApiError } from './orulo-api.client';
import {
  extractMediaUrls,
  extractTypologies,
  idsChanged,
  mapBuildingToEmpreendimento,
  mapBuildingVitrine,
} from './orulo-mapper';
import {
  decryptOruloSecret,
  encryptOruloSecret,
} from './orulo-token.crypto';
import {
  ORULO_MAX_IMAGES,
  ORULO_RECONCILE_MIN_MS,
  ORULO_TAG,
  oruloExternalKey,
} from './orulo.constants';
import { oruloPublicOrigin } from './orulo-frontend-origin';
import { extractOruloBuildingIds, oruloTotalPages } from './orulo-ids';
import type { OruloWebhookPayload } from './orulo-api.types';
import { slugifyPublico } from '../empreendimentos/empreendimentos.service';
import {
  isOruloRemoval,
  routeOruloWebhook,
} from './orulo-webhook-policy';

/** Janela em que o mesmo aviso não é processado de novo. A Órulo deduplica em ~5 min. */
const WEBHOOK_DEDUPE_MS = 3 * 60 * 1000;
/** Teto de conferências em andamento. O excedente fica para a reconciliação. */
const WEBHOOK_MAX_PENDING = 400;

@Injectable()
export class OruloSyncService implements OnModuleInit {
  private readonly logger = new Logger(OruloSyncService.name);
  private ticking = false;
  private pendingWebhooks = 0;
  private readonly seenWebhooks = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly api: OruloApiClient,
    private readonly config: ConfigService,
  ) {}

  onModuleInit() {
    const hours = 6 * 60 * 60 * 1000;
    setInterval(() => {
      void this.reconcileDueConnections();
    }, hours);
    setTimeout(() => void this.reconcileDueConnections(), 60_000);
  }

  async handleWebhook(payload: OruloWebhookPayload) {
    const buildingId = Number(payload.properties?.building_id);
    const status = String(payload.properties?.status ?? '').trim();
    const clientId = payload.properties?.client_id?.trim() || undefined;
    if (!Number.isFinite(buildingId) || buildingId <= 0 || !status) {
      this.logger.warn('Webhook Órulo sem building_id ou status.');
      return { ok: true };
    }

    const route = routeOruloWebhook({ status, clientId });
    if (route === 'ignore') {
      this.logger.warn(
        `Webhook Órulo ignorado (status=${status}, client_id=${clientId ? 'sim' : 'não'}).`,
      );
      return { ok: true };
    }

    const dedupeKey = `${status}:${buildingId}:${clientId ?? '*'}`;
    if (this.seenWebhookRecently(dedupeKey)) {
      return { ok: true };
    }

    let connections =
      route === 'distribution'
        ? await this.connectionsForEvent(clientId)
        : await this.connectionsForEvent(undefined);

    if (isOruloRemoval(status) && connections.length > 0) {
      const local = await this.prisma.empreendimento.findMany({
        where: {
          oruloBuildingId: buildingId,
          tenantId: { in: connections.map((item) => item.tenantId) },
        },
        select: { tenantId: true },
      });
      const tenants = new Set(local.map((item) => item.tenantId));
      connections = connections.filter((item) => tenants.has(item.tenantId));
    }

    if (connections.length === 0) return { ok: true };

    if (this.pendingWebhooks + connections.length > WEBHOOK_MAX_PENDING) {
      this.forgetWebhook(dedupeKey);
      this.logger.warn(
        `Fila do webhook Órulo cheia — #${buildingId} fica para a reconciliação.`,
      );
      return { ok: true };
    }

    this.pendingWebhooks += connections.length;
    setImmediate(() => {
      void this.processEvent(connections, buildingId, status).finally(() => {
        this.pendingWebhooks = Math.max(
          0,
          this.pendingWebhooks - connections.length,
        );
      });
    });
    return { ok: true };
  }

  async syncConnection(connectionId: string, full = true) {
    const connection = await this.prisma.tenantOruloConnection.findUnique({
      where: { id: connectionId },
    });
    if (!connection?.ativo) {
      throw new BadRequestException('Conexão Órulo inativa ou inexistente.');
    }
    if (connection.syncing) {
      return { ok: true, started: false };
    }

    await this.prisma.tenantOruloConnection.update({
      where: { id: connection.id },
      data: { syncing: true, lastError: null },
    });

    void this.runSync(connection.id, full);
    return { ok: true, started: true };
  }

  private async runSync(connectionId: string, _full: boolean) {
    try {
      const connection = await this.requireConnection(connectionId);
      const token = await this.ensureClientToken(connection);
      await this.api.getConfig(token);

      const activeIds = await this.collectCatalogIds(token);
      this.logger.log(
        `Órulo sync ${connection.id}: ${activeIds.length} empreendimento(s) na API.`,
      );
      let imported = 0;
      const failures: string[] = [];
      for (const buildingId of activeIds) {
        try {
          await this.upsertBuilding(connection.tenantId, token, buildingId, true);
          imported += 1;
        } catch (error) {
          const message =
            error instanceof Error ? error.message : String(error);
          failures.push(`#${buildingId}: ${message}`);
          this.logger.warn(`Órulo #${buildingId}: ${message}`);
        }
      }

      if (connection.lastReconcileAt) {
        try {
          const after = this.updatedAfter(connection.lastReconcileAt);
          const removedIds = await this.collectRemovedIds(token, after);
          for (const buildingId of removedIds) {
            await this.softRemove(connection.tenantId, buildingId);
          }
        } catch (error) {
          this.logger.warn(
            `Órulo ids/removed ignorado: ${
              error instanceof Error ? error.message : error
            }`,
          );
        }
      }

      await this.prisma.tenantOruloConnection.update({
        where: { id: connectionId },
        data: {
          syncing: false,
          lastFullSyncAt: new Date(),
          lastReconcileAt: new Date(),
          lastError:
            imported === 0
              ? activeIds.length === 0
                ? 'A Órulo autenticou, mas /buildings/ids/active e /buildings não retornaram IDs. Peça ao suporte para confirmar a distribuição deste Client ID.'
                : `A API listou ${activeIds.length} ID(s), mas nenhum foi gravado. ${failures[0] ?? ''}`
              : failures.length
                ? `${imported} importado(s); ${failures.length} falha(s). ${failures[0]}`
                : null,
        },
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Falha na sincronização Órulo.';
      this.logger.error(message);
      await this.prisma.tenantOruloConnection.update({
        where: { id: connectionId },
        data: { syncing: false, lastError: message.slice(0, 500) },
      });
    }
  }

  private async processEvent(
    connections: { id: string; tenantId: string; clientId: string }[],
    buildingId: number,
    status: string,
  ) {
    for (const connection of connections) {
      try {
        const row = await this.requireConnection(connection.id);
        if (isOruloRemoval(status)) {
          const gone = await this.confirmBuildingGone(row, buildingId);
          if (!gone) {
            this.logger.warn(
              `Órulo ${status} #${buildingId} tenant ${row.tenantId} ignorado: a API ainda lista o empreendimento.`,
            );
            continue;
          }
          if (status === 'removed') {
            await this.softRemove(row.tenantId, buildingId);
          } else {
            await this.hardRemove(row.tenantId, buildingId);
          }
          continue;
        }
        const token = await this.ensureClientToken(row);
        if (status === 'active' || status === 'added_to_distribution') {
          await this.upsertBuilding(row.tenantId, token, buildingId, false);
        }
      } catch (error) {
        if (error instanceof OruloApiError && error.status === 404) {
          continue;
        }
        this.logger.warn(
          `Órulo evento ${status} #${buildingId} tenant ${connection.tenantId}: ${
            error instanceof Error ? error.message : error
          }`,
        );
      }
    }
  }

  async upsertBuilding(
    tenantId: string,
    token: string,
    buildingId: number,
    fetchMediaAlways: boolean,
  ) {
    const building = await this.api.getBuilding(token, buildingId);
    const mapped = mapBuildingToEmpreendimento(building);
    const existing = await this.prisma.empreendimento.findFirst({
      where: { tenantId, oruloBuildingId: buildingId },
    });

    const needMedia =
      fetchMediaAlways ||
      !existing ||
      idsChanged(existing.oruloImageIds, mapped.imageIds) ||
      idsChanged(existing.oruloFloorPlanIds, mapped.floorPlanIds);

    let images: StoredImage[] = [
      ...extractMediaUrls(building.default_image),
      ...extractMediaUrls(building.images),
    ].slice(0, ORULO_MAX_IMAGES);
    let plantas: StoredImage[] = extractMediaUrls(building.floor_plans).slice(
      0,
      ORULO_MAX_IMAGES,
    );
    let typologies = extractTypologies(building);
    try {
      typologies = extractTypologies(await this.api.getTypologies(token, buildingId));
      if (typologies.length === 0) typologies = extractTypologies(building);
    } catch (error) {
      if (!(error instanceof OruloApiError && error.status === 404)) {
        this.logger.warn(
          `Tipologias Órulo #${buildingId}: ${
            error instanceof Error ? error.message : error
          }`,
        );
      }
    }
    if (needMedia) {
      try {
        const extra = extractMediaUrls(await this.api.getImages(token, buildingId));
        if (extra.length > 0) images = extra.slice(0, ORULO_MAX_IMAGES);
      } catch (error) {
        this.logger.warn(
          `Fotos Órulo #${buildingId}: ${
            error instanceof Error ? error.message : error
          }`,
        );
      }
      try {
        const extra = extractMediaUrls(
          await this.api.getFloorPlans(token, buildingId),
        );
        if (extra.length > 0) plantas = extra.slice(0, ORULO_MAX_IMAGES);
      } catch (error) {
        this.logger.warn(
          `Plantas Órulo #${buildingId}: ${
            error instanceof Error ? error.message : error
          }`,
        );
      }
    } else if (existing) {
      const prev = Array.isArray(existing.imagens) ? existing.imagens : [];
      images = (prev as { url?: string }[])
        .filter((item) => typeof item?.url === 'string')
        .map((item) => ({ url: item.url as string, publicId: '' }));
      const prevVitrine = normalizeEmpreendimentoVitrine(existing.vitrine);
      if (prevVitrine?.plantas.length && plantas.length === 0) {
        plantas = prevVitrine.plantas.map((url) => ({ url, publicId: '' }));
      }
    }
    if (images.length === 0 && plantas.length > 0) {
      images = plantas.slice(0, 1);
    }

    const construtoraId = await this.resolveConstrutora(
      tenantId,
      mapped.developerName,
    );
    const localidadeId = await this.resolveLocalidade(tenantId, mapped.cidade);
    const tags = this.mergeTags(existing?.tags ?? [], [ORULO_TAG]);
    const stored = serializeStoredImages(images);
    const prevVitrine = normalizeEmpreendimentoVitrine(existing?.vitrine);
    const mappedVitrine = mapBuildingVitrine(building, {
      plantas: plantas.map((item) => item.largeUrl ?? item.url),
      tipologias: typologies,
    });
    const vitrine = normalizeEmpreendimentoVitrine({
      ...prevVitrine,
      ...mappedVitrine,
      headline: prevVitrine?.headline ?? null,
      lazer:
        mappedVitrine.lazer.length > 0
          ? mappedVitrine.lazer
          : (prevVitrine?.lazer ?? []),
      infraestrutura: prevVitrine?.infraestrutura ?? [],
      detalhesUnidade:
        mappedVitrine.detalhesUnidade.length > 0
          ? mappedVitrine.detalhesUnidade
          : (prevVitrine?.detalhesUnidade ?? []),
      diferenciais:
        mappedVitrine.detalhesUnidade.length > 0
          ? mappedVitrine.detalhesUnidade
          : (prevVitrine?.diferenciais ?? []),
      tipologias: mappedVitrine.tipologias.length
        ? mappedVitrine.tipologias
        : (prevVitrine?.tipologias ?? []),
      tiposUnidade: mappedVitrine.tiposUnidade.length
        ? mappedVitrine.tiposUnidade
        : (prevVitrine?.tiposUnidade ?? []),
    });

    const catalogo = catalogoFromTipologias(vitrine?.tipologias ?? []);
    const valorReferencia = catalogo.valorReferencia ?? mapped.valorReferencia;
    const areaM2 = catalogo.areaM2 ?? mapped.areaM2;
    const vitrineComM2 = aplicarValorM2NaVitrine(
      vitrine,
      valorReferencia,
      areaM2,
    );
    const data = {
      nome: mapped.nome,
      cidade: mapped.cidade,
      endereco: mapped.endereco,
      tipo: mapped.tipo,
      status: mapped.status,
      previsaoEntrega: this.toDate(mapped.previsaoEntrega),
      quartos: catalogo.quartos ?? mapped.quartos,
      banheiros: catalogo.banheiros ?? mapped.banheiros,
      vagas: catalogo.vagas ?? mapped.vagas,
      valorReferencia,
      areaM2,
      observacao: mapped.observacao,
      vitrine:
        vitrineComM2 === null
          ? Prisma.JsonNull
          : (vitrineComM2 as Prisma.InputJsonValue),
      externalUrl: mapped.externalUrl,
      construtoraId,
      localidadeId,
      tags,
      imagens: stored,
      imagemUrl: images[0]?.url ?? null,
      oruloBuildingId: buildingId,
      oruloImageIds: mapped.imageIds,
      oruloFloorPlanIds: mapped.floorPlanIds,
      oruloStatus: 'active',
      oruloSyncedAt: new Date(),
      ativo: true,
    };

    const saved = existing
      ? await this.prisma.empreendimento.update({
          where: { id: existing.id },
          data,
        })
      : await this.prisma.empreendimento.create({
          data: {
            tenantId,
            externalKey: oruloExternalKey(buildingId),
            ...data,
          },
        });

    try {
      await this.pushPublicationLinks(token, buildingId, saved, true);
    } catch (error) {
      this.logger.warn(
        `Publication links #${buildingId}: ${
          error instanceof Error ? error.message : error
        }`,
      );
    }
    return saved;
  }

  async softRemove(tenantId: string, buildingId: number) {
    const existing = await this.prisma.empreendimento.findFirst({
      where: { tenantId, oruloBuildingId: buildingId },
    });
    if (!existing) return;
    await this.prisma.empreendimento.update({
      where: { id: existing.id },
      data: { ativo: false, oruloStatus: 'removed', oruloSyncedAt: new Date() },
    });
    try {
      const connection = await this.prisma.tenantOruloConnection.findUnique({
        where: { tenantId },
      });
      if (connection?.ativo) {
        const token = await this.ensureClientToken(connection);
        await this.pushPublicationLinks(token, buildingId, existing, false);
      }
    } catch (error) {
      this.logger.warn(
        `Não foi possível despublicar #${buildingId}: ${
          error instanceof Error ? error.message : error
        }`,
      );
    }
  }

  async hardRemove(tenantId: string, buildingId: number) {
    const existing = await this.prisma.empreendimento.findFirst({
      where: { tenantId, oruloBuildingId: buildingId },
      include: {
        _count: { select: { leads: true, documentacoes: true, propostas: true } },
      },
    });
    if (!existing) return;
    const linked =
      existing._count.leads +
      existing._count.documentacoes +
      existing._count.propostas;
    try {
      const connection = await this.prisma.tenantOruloConnection.findUnique({
        where: { tenantId },
      });
      if (connection?.ativo) {
        const token = await this.ensureClientToken(connection);
        await this.pushPublicationLinks(token, buildingId, existing, false);
      }
    } catch (error) {
      this.logger.warn(
        `Não foi possível despublicar #${buildingId}: ${
          error instanceof Error ? error.message : error
        }`,
      );
    }
    if (linked > 0) {
      await this.prisma.empreendimento.update({
        where: { id: existing.id },
        data: {
          ativo: false,
          oruloStatus: 'excluded',
          oruloSyncedAt: new Date(),
        },
      });
      return;
    }
    await this.prisma.empreendimento.delete({ where: { id: existing.id } });
  }

  private async pushPublicationLinks(
    token: string,
    buildingId: number,
    item: { id: string; nome: string; tenantId: string },
    active: boolean,
  ) {
    const frontend = oruloPublicOrigin(this.config.get<string>('FRONTEND_URL'));
    if (!frontend) return;
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: item.tenantId },
      select: { slug: true },
    });
    const slug = tenant?.slug?.trim();
    if (!slug) return;
    const path = `/publico/empreendimento/${encodeURIComponent(slug)}/${slugifyPublico(item.nome)}`;
    await this.api.putPublicationLinks(token, buildingId, [
      { url: `${frontend}${path}`, active },
    ]);
  }

  private async collectCatalogIds(token: string) {
    const fromActive = await this.paginateIds((page) =>
      this.api.listActiveIds(token, page),
    );
    if (fromActive.length > 0) return fromActive;
    return this.paginateIds((page) => this.api.listBuildings(token, page));
  }

  private async collectRemovedIds(token: string, updatedAfter: string) {
    return this.paginateIds((page) =>
      this.api.listRemovedIds(token, updatedAfter, page),
    );
  }

  private async paginateIds(
    fetchPage: (page: number) => Promise<unknown>,
  ) {
    const ids: number[] = [];
    let page = 1;
    let totalPages = 1;
    do {
      const res = await fetchPage(page);
      ids.push(...extractOruloBuildingIds(res));
      totalPages = oruloTotalPages(res, page);
      page += 1;
    } while (page <= totalPages);
    return [...new Set(ids)];
  }

  private updatedAfter(last: Date | null) {
    const now = Date.now();
    const maxWindow = 89 * 24 * 60 * 60 * 1000;
    const from = last?.getTime() ?? now - 7 * 24 * 60 * 60 * 1000;
    const safe = new Date(Math.max(from, now - maxWindow));
    const dd = String(safe.getUTCDate()).padStart(2, '0');
    const mm = String(safe.getUTCMonth() + 1).padStart(2, '0');
    const yyyy = safe.getUTCFullYear();
    const hh = String(safe.getUTCHours()).padStart(2, '0');
    const min = String(safe.getUTCMinutes()).padStart(2, '0');
    const ss = String(safe.getUTCSeconds()).padStart(2, '0');
    return `${dd}/${mm}/${yyyy} ${hh}:${min}:${ss}`;
  }

  /**
   * Remoção só acontece se a própria Órulo deixar de devolver o empreendimento
   * para essa credencial (404). Aviso forjado, com o imóvel ainda no catálogo,
   * não desativa nem apaga. Falha de rede ou token também não apaga: a
   * reconciliação diária cobre o evento verdadeiro.
   */
  private async confirmBuildingGone(
    connection: {
      id: string;
      clientId: string;
      clientSecret: string;
      accessToken: string | null;
    },
    buildingId: number,
  ): Promise<boolean> {
    const missing = async (token: string) => {
      try {
        await this.api.getBuilding(token, buildingId);
        return false;
      } catch (error) {
        if (error instanceof OruloApiError && error.status === 404) return true;
        throw error;
      }
    };

    try {
      return await missing(await this.ensureClientToken(connection));
    } catch (error) {
      if (error instanceof OruloApiError && error.status === 401) {
        try {
          return await missing(await this.refreshClientToken(connection));
        } catch (retry) {
          if (retry instanceof OruloApiError && retry.status === 404) return true;
          this.logger.warn(
            `Órulo não confirmou a remoção #${buildingId}: ${
              retry instanceof Error ? retry.message : retry
            }`,
          );
          return false;
        }
      }
      this.logger.warn(
        `Órulo não confirmou a remoção #${buildingId}: ${
          error instanceof Error ? error.message : error
        }`,
      );
      return false;
    }
  }

  private seenWebhookRecently(key: string): boolean {
    const now = Date.now();
    const previous = this.seenWebhooks.get(key);
    if (previous !== undefined && now - previous < WEBHOOK_DEDUPE_MS) {
      return true;
    }
    this.seenWebhooks.set(key, now);
    if (this.seenWebhooks.size > 2000) {
      const oldest = this.seenWebhooks.keys().next().value;
      if (oldest !== undefined) this.seenWebhooks.delete(oldest);
    }
    return false;
  }

  private forgetWebhook(key: string) {
    this.seenWebhooks.delete(key);
  }

  private async connectionsForEvent(clientId?: string) {
    if (clientId) {
      const one = await this.prisma.tenantOruloConnection.findFirst({
        where: { clientId, ativo: true },
        select: { id: true, tenantId: true, clientId: true },
      });
      return one ? [one] : [];
    }
    return this.prisma.tenantOruloConnection.findMany({
      where: { ativo: true },
      select: { id: true, tenantId: true, clientId: true },
    });
  }

  private async reconcileDueConnections() {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const cutoff = new Date(Date.now() - ORULO_RECONCILE_MIN_MS);
      const due = await this.prisma.tenantOruloConnection.findMany({
        where: {
          ativo: true,
          syncing: false,
          OR: [{ lastReconcileAt: null }, { lastReconcileAt: { lt: cutoff } }],
        },
        select: { id: true },
      });
      for (const row of due) {
        await this.syncConnection(row.id, false);
      }
    } finally {
      this.ticking = false;
    }
  }

  async ensureClientToken(connection: {
    id: string;
    clientId: string;
    clientSecret: string;
    accessToken: string | null;
  }) {
    if (connection.accessToken) {
      return decryptOruloSecret(connection.accessToken, this.config);
    }
    return this.refreshClientToken(connection);
  }

  async refreshClientToken(connection: {
    id: string;
    clientId: string;
    clientSecret: string;
  }) {
    const secret = decryptOruloSecret(connection.clientSecret, this.config);
    const token = await this.api.clientCredentials(connection.clientId, secret);
    await this.prisma.tenantOruloConnection.update({
      where: { id: connection.id },
      data: { accessToken: encryptOruloSecret(token, this.config) },
    });
    return token;
  }

  private async requireConnection(id: string) {
    const connection = await this.prisma.tenantOruloConnection.findUnique({
      where: { id },
    });
    if (!connection) {
      throw new BadRequestException('Conexão Órulo não encontrada.');
    }
    return connection;
  }

  private async resolveConstrutora(tenantId: string, nome: string | null) {
    if (!nome) return null;
    const existing = await this.prisma.construtora.findFirst({
      where: { tenantId, nome: { equals: nome, mode: 'insensitive' } },
      select: { id: true },
    });
    if (existing) return existing.id;
    const created = await this.prisma.construtora.create({
      data: {
        tenantId,
        nome,
        codigo: await nextConstrutoraCodigo(this.prisma, tenantId),
      },
      select: { id: true },
    });
    return created.id;
  }

  private async resolveLocalidade(tenantId: string, nome: string | null) {
    if (!nome) return null;
    const existing = await this.prisma.localidade.findFirst({
      where: { tenantId, nome: { equals: nome, mode: 'insensitive' } },
      select: { id: true },
    });
    if (existing) return existing.id;
    const created = await this.prisma.localidade.create({
      data: { tenantId, nome },
      select: { id: true },
    });
    return created.id;
  }

  private mergeTags(current: string[], extra: string[]) {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const tag of [...current, ...extra]) {
      const label = tag.trim();
      if (!label) continue;
      const key = label.toLocaleLowerCase('pt-BR');
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(label);
    }
    return out;
  }

  private toDate(value: string | null): Date | null {
    if (!value) return null;
    const date = new Date(`${value.slice(0, 10)}T00:00:00.000Z`);
    return Number.isNaN(date.getTime()) ? null : date;
  }
}

export type OruloConnectionRow = Prisma.TenantOruloConnectionGetPayload<{
  select: {
    id: true;
    tenantId: true;
    clientId: true;
    ativo: true;
    lastFullSyncAt: true;
    lastReconcileAt: true;
    lastError: true;
    syncing: true;
    createdAt: true;
    updatedAt: true;
  };
}>;
