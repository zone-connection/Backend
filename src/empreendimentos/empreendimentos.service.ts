import { MediaService } from "../media/media.service";
import {
  EMPREENDIMENTO_MAX_IMAGES,
  resolveEmpreendimentoImages,
  serializeStoredImages,
  type StoredImage,
} from "../media/stored-image";
import { MatchingService } from "../matching/matching.service";
import { CreateEmpreendimentoDto } from "./dto/create-empreendimento.dto";
import { UpdateEmpreendimentoDto } from "./dto/update-empreendimento.dto";
import { QueryEmpreendimentosDto } from "./dto/query-empreendimentos.dto";
import { normalizeCor } from "../common/utils/cor";
import { prismaTableOrderBy } from "../common/utils/table-sort";
import { AuthenticatedUser } from "../common/types/authenticated-user";
import { requireTenantId } from "../common/utils/tenant";
import { requesterHasModuleVerb } from "../common/utils/user-permissions";
import { parseUserCodigo } from "../common/utils/user-codigo";
import { parseConstrutoraCodigo } from "../common/utils/construtora-codigo";
import { ImportarImoveisDto } from "./dto/importar-imoveis.dto";
import { PrismaService } from "../prisma/prisma.service";
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma, Role } from "@prisma/client";
import {
  aplicarValorM2NaVitrine,
  catalogoFromTipologias,
  normalizeEmpreendimentoVitrine,
} from "./empreendimento-vitrine";
import {
  CAPTACAO_IMOVEL_TIPO_LABEL,
  imovelTitulo,
} from "../captacao/captacao.constants";
import {
  escolherCorretorPublico,
  type CorretorPublico,
} from "./corretor-publico";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function slugifyPublico(value: string) {
  const slug = value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return slug || "empreendimento";
}

const MATCHING_FIELDS = [
  "cidade",
  "localidadeId",
  "construtoraId",
  "quartos",
  "vagas",
  "valorReferencia",
  "tags",
  "ativo",
  "vitrine",
] as const;
const empreendimentoSelect = {
  id: true,
  tenantId: true,
  nome: true,
  cor: true,
  construtoraId: true,
  corretorId: true,
  localidadeId: true,
  cidade: true,
  endereco: true,
  tipo: true,
  categoriaSiteId: true,
  categoriaSite: { select: { id: true, nome: true, slug: true, icone: true } },
  status: true,
  previsaoEntrega: true,
  tags: true,
  observacao: true,
  vitrine: true,
  quartos: true,
  banheiros: true,
  vagas: true,
  valorReferencia: true,
  iptu: true,
  valorCondominio: true,
  rendaAPartirDe: true,
  areaM2: true,
  externalUrl: true,
  imagemUrl: true,
  imagens: true,
  externalKey: true,
  ativo: true,
  visivelNoSite: true,
  oruloBuildingId: true,
  oruloStatus: true,
  oruloSyncedAt: true,
  createdAt: true,
  updatedAt: true,
  construtora: { select: { id: true, nome: true, cor: true, codigo: true } },
  corretor: { select: { id: true, name: true, codigo: true } },
  localidade: { select: { id: true, nome: true } },
  imovel: { select: { id: true } },
} as const;

type EmpreendimentoRow = Prisma.EmpreendimentoGetPayload<{
  select: typeof empreendimentoSelect;
}>;

@Injectable()
export class EmpreendimentosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly media: MediaService,
    private readonly matching: MatchingService,
  ) {}

  async listMatches(id: string, requester: AuthenticatedUser) {
    return this.matching.matchForEmpreendimento(id, requester);
  }

  async list(query: QueryEmpreendimentosDto, requester: AuthenticatedUser) {
    const tenantId = requireTenantId(requester);
    const items = await this.prisma.empreendimento.findMany({
      where: {
        tenantId,
        ...(query.construtoraId ? { construtoraId: query.construtoraId } : {}),
        ...(query.ativo !== undefined ? { ativo: query.ativo } : {}),
      },
      select: empreendimentoSelect,
      orderBy: prismaTableOrderBy(query.sort, "nome"),
    });
    return this.attachMatchResumo(
      items.map((item) => this.present(item, { capaOnly: true })),
    );
  }

  async findOne(id: string, requester: AuthenticatedUser) {
    const tenantId = requireTenantId(requester);
    const item = await this.prisma.empreendimento.findFirst({
      where: { id, tenantId },
      select: empreendimentoSelect,
    });
    if (!item) throw new NotFoundException("Empreendimento não encontrado.");
    const [presented] = await this.attachMatchResumo([this.present(item)]);
    return presented;
  }

  /** Ficha pública para compartilhar (sem dados internos do CRM). */
  async findPublic(id: string, compartilhador: CorretorPublico | null = null) {
    if (!UUID_RE.test(id)) {
      throw new NotFoundException("Empreendimento não encontrado.");
    }
    const item = await this.prisma.empreendimento.findFirst({
      where: { id },
      select: this.publicSelect(),
    });
    if (!item) throw new NotFoundException("Empreendimento não encontrado.");
    if (!item.ativo || !item.visivelNoSite) {
      throw new NotFoundException("Empreendimento não encontrado.");
    }
    const vinculados = await this.prisma.imovel.findMany({
      where: { empreendimentoId: item.id, tenantId: item.tenantId },
      select: this.publicImovelSelect(),
      orderBy: { updatedAt: "desc" },
    });
    return {
      ...this.presentPublic(item, compartilhador),
      imoveis: vinculados.map((row) =>
        this.presentPublicImovel(row, item.tenant.slug),
      ),
    };
  }

  async findPublicBySlug(tenantSlug: string, slug: string) {
    const hit = await this.findPublicHit(tenantSlug, slug);
    return this.findPublic(hit.id);
  }

  async findPublicByCorretor(
    tenantSlug: string,
    corretorSlug: string,
    slug: string,
  ) {
    const hit = await this.findPublicHit(tenantSlug, slug);
    const users = await this.prisma.user.findMany({
      where: { tenantId: hit.tenantId, status: "ativo" },
      select: {
        name: true,
        codigo: true,
        email: true,
        phone: true,
        whatsapp: true,
        creci: true,
      },
    });
    const compartilhador = escolherCorretorPublico(users, corretorSlug);
    if (!compartilhador) {
      throw new NotFoundException("Empreendimento não encontrado.");
    }
    return this.findPublic(hit.id, compartilhador);
  }

  private async findPublicHit(tenantSlug: string, slug: string) {
    const tenant = await this.prisma.tenant.findFirst({
      where: { slug: tenantSlug },
      select: { id: true },
    });
    if (!tenant) throw new NotFoundException("Empreendimento não encontrado.");
    const rows = await this.prisma.empreendimento.findMany({
      where: { tenantId: tenant.id },
      select: { id: true, nome: true },
      orderBy: { createdAt: "asc" },
    });
    const hit = rows.find((row) => slugifyPublico(row.nome) === slug);
    if (!hit) throw new NotFoundException("Empreendimento não encontrado.");
    return { id: hit.id, tenantId: tenant.id };
  }

  async listPublicCatalog(tenantSlug: string) {
    const tenant = await this.requirePublicTenant(tenantSlug);
    const [empreendimentos, imoveis] = await Promise.all([
      this.prisma.empreendimento.findMany({
        where: { tenantId: tenant.id, ativo: true, visivelNoSite: true },
        select: this.publicSelect(),
        orderBy: { nome: "asc" },
      }),
      this.prisma.imovel.findMany({
        where: {
          tenantId: tenant.id,
          OR: [
            { visivelNoSite: true },
            {
              empreendimentoId: { not: null },
              empreendimento: {
                visivelNoSite: true,
                ativo: true,
                NOT: { externalKey: { startsWith: "captacao-imovel-" } },
              },
            },
          ],
        },
        select: this.publicImovelSelect(),
        orderBy: { updatedAt: "desc" },
      }),
    ]);
    return {
      tenantSlug: tenant.slug,
      imobiliaria: tenant.name,
      categorias: await this.listCategoriasPublicas(tenant.id),
      empreendimentos: empreendimentos
        .filter((row) => !row.externalKey.startsWith("captacao-imovel-"))
        .map((row) => this.presentPublicCard(row)),
      imoveis: imoveis.map((row) => this.presentPublicImovel(row, tenant.slug)),
    };
  }

  async findPublicImovel(tenantSlug: string, id: string) {
    if (!UUID_RE.test(id)) {
      throw new NotFoundException("Imóvel não encontrado.");
    }
    const tenant = await this.requirePublicTenant(tenantSlug);
    const item = await this.prisma.imovel.findFirst({
      where: {
        id,
        tenantId: tenant.id,
        OR: [
          { visivelNoSite: true },
          {
            empreendimentoId: { not: null },
            empreendimento: {
              visivelNoSite: true,
              ativo: true,
              NOT: { externalKey: { startsWith: "captacao-imovel-" } },
            },
          },
        ],
      },
      select: this.publicImovelSelect(),
    });
    if (!item) throw new NotFoundException("Imóvel não encontrado.");
    return this.presentPublicImovel(item, tenant.slug);
  }

  private async requirePublicTenant(tenantSlug: string) {
    const tenant = await this.prisma.tenant.findFirst({
      where: { slug: tenantSlug, status: "ativo" },
      select: { id: true, slug: true, name: true },
    });
    if (!tenant) throw new NotFoundException("Catálogo não encontrado.");
    return tenant;
  }

  private publicImovelSelect() {
    return {
      id: true,
      tipo: true,
      logradouro: true,
      numero: true,
      complemento: true,
      bairro: true,
      cidade: true,
      estado: true,
      area: true,
      quartos: true,
      suites: true,
      banheiros: true,
      vagas: true,
      valor: true,
      fotoUrl: true,
      fotos: {
        select: { url: true, sortOrder: true },
        orderBy: { sortOrder: "asc" as const },
      },
      empreendimento: {
        select: {
          id: true,
          nome: true,
          status: true,
          tipo: true,
          cidade: true,
          categoriaSite: { select: { slug: true, nome: true } },
        },
      },
      vendaUsado: {
        select: { status: true, precoVenda: true },
      },
    } as const;
  }

  private publicSelect() {
    return {
      ...empreendimentoSelect,
      tenant: {
        select: {
          name: true,
          slug: true,
          logoUrl: true,
          telefone: true,
          email: true,
          endereco: true,
          cidade: true,
          creci: true,
          primaryColor: true,
        },
      },
    } as const;
  }

  private presentPublic(
    item: EmpreendimentoRow & {
      tenant: {
        name: string;
        slug: string;
        logoUrl: string | null;
        telefone: string;
        email: string;
        endereco: string;
        cidade: string;
        creci: string;
        primaryColor: string | null;
      };
    },
    compartilhador: CorretorPublico | null = null,
  ) {
    const stored = resolveEmpreendimentoImages(item);
    const vitrine = aplicarValorM2NaVitrine(
      normalizeEmpreendimentoVitrine(item.vitrine),
      item.valorReferencia,
      item.areaM2,
    );
    return {
      kind: "empreendimento" as const,
      id: item.id,
      nome: item.nome,
      cidade: item.cidade,
      endereco: item.endereco,
      tipo: item.tipo,
      status: item.status,
      previsaoEntrega: item.previsaoEntrega
        ? item.previsaoEntrega.toISOString().slice(0, 10)
        : null,
      quartos: item.quartos,
      banheiros: item.banheiros,
      suites: vitrine?.suites ?? null,
      vagas: item.vagas,
      valorReferencia: item.valorReferencia,
      valor: item.valorReferencia,
      areaM2: item.areaM2,
      badge: item.status?.trim() || "Empreendimento",
      categoriaSlug: item.categoriaSite?.slug ?? null,
      categoriaNome: item.categoriaSite?.nome ?? null,
      imagens: stored.slice(0, EMPREENDIMENTO_MAX_IMAGES).map((image) => image.largeUrl || image.url),
      localidade: item.localidade?.nome ?? null,
      construtora: item.construtora?.nome ?? null,
      vitrine,
      imobiliaria: item.tenant.name,
      tenantSlug: item.tenant.slug,
      slug: slugifyPublico(item.nome),
      logoUrl: item.tenant.logoUrl,
      telefone: item.tenant.telefone || null,
      email: item.tenant.email || null,
      imobiliariaEndereco: item.tenant.endereco || null,
      imobiliariaCidade: item.tenant.cidade || null,
      creci: item.tenant.creci || null,
      cor: item.tenant.primaryColor || item.cor,
      compartilhador,
    };
  }

  private presentPublicCard(
    item: EmpreendimentoRow & {
      tenant: { name: string; slug: string };
    },
  ) {
    const stored = resolveEmpreendimentoImages(item);
    const imagens = stored.slice(0, EMPREENDIMENTO_MAX_IMAGES).map((image) => image.largeUrl || image.url);
    const vitrine = aplicarValorM2NaVitrine(
      normalizeEmpreendimentoVitrine(item.vitrine),
      item.valorReferencia,
      item.areaM2,
    );
    const valor =
      item.valorReferencia ??
      vitrine?.tipologias
        .map((row) => row.valor)
        .filter((value): value is number => value != null)
        .sort((a, b) => a - b)[0] ??
      null;
    return {
      kind: "empreendimento" as const,
      id: item.id,
      slug: slugifyPublico(item.nome),
      nome: item.nome,
      cidade: item.cidade,
      endereco: item.endereco,
      localidade: item.localidade?.nome ?? null,
      tipo: item.tipo,
      status: item.status,
      badge: item.status?.trim() || "Empreendimento",
      categoriaSlug: item.categoriaSite?.slug ?? null,
      categoriaNome: item.categoriaSite?.nome ?? null,
      quartos: item.quartos,
      banheiros: item.banheiros,
      suites: vitrine?.suites ?? null,
      vagas: item.vagas,
      areaM2: item.areaM2,
      valor,
      imagens,
      construtora: item.construtora?.nome ?? null,
    };
  }

  private presentPublicImovel(
    item: Prisma.ImovelGetPayload<{ select: ReturnType<EmpreendimentosService["publicImovelSelect"]> }>,
    tenantSlug: string,
  ) {
    const imagens = item.fotos.length
      ? item.fotos.map((foto) => foto.url)
      : item.fotoUrl
        ? [item.fotoUrl]
        : [];
    const endereco = [item.logradouro, item.numero, item.complemento]
      .map((parte) => parte.trim())
      .filter(Boolean)
      .join(", ");
    const area = item.area == null ? null : Number(item.area);
    const precoUsado =
      item.vendaUsado?.precoVenda == null
        ? null
        : Number(item.vendaUsado.precoVenda);
    const preco = precoUsado ?? item.valor ?? null;
    return {
      kind: "imovel" as const,
      id: item.id,
      slug: `imovel-${item.id}`,
      nome: imovelTitulo(item),
      cidade: item.cidade || item.empreendimento?.cidade || null,
      endereco: endereco || null,
      bairro: item.bairro || null,
      estado: item.estado || null,
      localidade: item.bairro || item.cidade || null,
      tipo: CAPTACAO_IMOVEL_TIPO_LABEL[item.tipo] ?? item.tipo,
      status: item.vendaUsado?.status ?? item.empreendimento?.status ?? null,
      badge: item.vendaUsado ? "Usado" : "Imóvel",
      categoriaSlug: item.empreendimento?.categoriaSite?.slug ?? null,
      categoriaNome: item.empreendimento?.categoriaSite?.nome ?? null,
      quartos: item.quartos,
      banheiros: item.banheiros,
      suites: item.suites,
      vagas: item.vagas,
      areaM2: area != null && Number.isFinite(area) ? area : null,
      valor: Number.isFinite(preco) ? preco : null,
      imagens,
      empreendimentoId: item.empreendimento?.id ?? null,
      empreendimentoNome: item.empreendimento?.nome ?? null,
      empreendimentoSlug: item.empreendimento
        ? slugifyPublico(item.empreendimento.nome)
        : null,
      tenantSlug,
    };
  }

  private async findRow(id: string, requester: AuthenticatedUser) {
    const tenantId = requireTenantId(requester);
    const item = await this.prisma.empreendimento.findFirst({
      where: { id, tenantId },
      select: empreendimentoSelect,
    });
    if (!item) throw new NotFoundException("Empreendimento não encontrado.");
    return item;
  }

  async create(dto: CreateEmpreendimentoDto, requester: AuthenticatedUser) {
    this.assertCanCreate(requester);
    const tenantId = requireTenantId(requester);
    if (dto.construtoraId) {
      const construtora = await this.prisma.construtora.findFirst({
        where: { id: dto.construtoraId, tenantId },
        select: { id: true },
      });
      if (!construtora) {
        throw new NotFoundException("Construtora não encontrada.");
      }
    }
    const localidade = await this.resolveLocalidade(
      tenantId,
      dto.localidadeId,
    );
    const key = this.slugify(dto.nome);
    const vitrineNormalizada = normalizeEmpreendimentoVitrine(dto.vitrine);
    const catalogo = catalogoFromTipologias(vitrineNormalizada?.tipologias ?? []);
    const valorReferencia = dto.valorReferencia ?? catalogo.valorReferencia;
    const areaM2 = dto.areaM2 ?? catalogo.areaM2;
    const vitrine = aplicarValorM2NaVitrine(
      vitrineNormalizada,
      valorReferencia,
      areaM2,
    );
    const created = await this.prisma.empreendimento.create({
      data: {
        tenantId,
        nome: dto.nome.trim(),
        cor: normalizeCor(dto.cor),
        construtoraId: dto.construtoraId ?? null,
        localidadeId: localidade?.id ?? null,
        cidade: dto.cidade?.trim() || localidade?.nome || null,
        endereco: dto.endereco?.trim() || null,
        tipo: dto.tipo?.trim() || null,
        categoriaSiteId: await this.resolveCategoriaSiteId(
          tenantId,
          dto.categoriaSiteId,
        ),
        status: dto.status?.trim() || null,
        previsaoEntrega: this.toDate(dto.previsaoEntrega),
        tags: this.normalizeTags(dto.tags),
        observacao: dto.observacao?.trim() || null,
        vitrine: vitrine === null ? Prisma.JsonNull : (vitrine as Prisma.InputJsonValue),
        quartos: dto.quartos ?? catalogo.quartos,
        banheiros: dto.banheiros ?? catalogo.banheiros,
        vagas: dto.vagas ?? catalogo.vagas,
        valorReferencia,
        iptu: dto.iptu ?? null,
        valorCondominio: dto.valorCondominio ?? null,
        rendaAPartirDe: dto.rendaAPartirDe ?? null,
        areaM2,
        externalUrl: dto.externalUrl?.trim() || null,
        imagemUrl: null,
        imagens: [],
        externalKey: `manual-${key}-${Date.now()}`,
        ativo: dto.ativo ?? true,
        visivelNoSite: dto.visivelNoSite ?? true,
      },
      select: empreendimentoSelect,
    });
    void this.matching
      .runAfterEmpreendimentoChange(created.id, tenantId)
      .catch(() => undefined);
    return this.present(created);
  }

  async update(
    id: string,
    dto: UpdateEmpreendimentoDto,
    requester: AuthenticatedUser,
  ) {
    this.assertCanManage(requester);
    if (dto.visivelNoSite !== undefined && requester.role !== Role.admin) {
      throw new ForbiddenException(
        "Apenas administradores podem publicar empreendimentos no site.",
      );
    }
    const row = await this.findRow(id, requester);
    const localidade =
      dto.localidadeId !== undefined
        ? await this.resolveLocalidade(row.tenantId, dto.localidadeId)
        : undefined;
    const shouldRematch = MATCHING_FIELDS.some(
      (field) => dto[field] !== undefined,
    );
    const vitrineNormalizada =
      dto.vitrine !== undefined
        ? normalizeEmpreendimentoVitrine(dto.vitrine)
        : undefined;
    const catalogo = catalogoFromTipologias(vitrineNormalizada?.tipologias ?? []);
    const aplicarCatalogo = (vitrineNormalizada?.tipologias.length ?? 0) > 0;
    const valorReferencia =
      dto.valorReferencia !== undefined
        ? dto.valorReferencia
        : aplicarCatalogo
          ? catalogo.valorReferencia
          : row.valorReferencia;
    const areaM2 =
      dto.areaM2 !== undefined
        ? dto.areaM2
        : aplicarCatalogo
          ? catalogo.areaM2
          : row.areaM2;
    const vitrine =
      vitrineNormalizada !== undefined
        ? aplicarValorM2NaVitrine(vitrineNormalizada, valorReferencia, areaM2)
        : dto.valorReferencia !== undefined || dto.areaM2 !== undefined
          ? aplicarValorM2NaVitrine(
              normalizeEmpreendimentoVitrine(row.vitrine),
              valorReferencia,
              areaM2,
            )
          : undefined;
    const updated = await this.prisma.empreendimento.update({
      where: { id },
      data: {
        ...(dto.nome !== undefined ? { nome: dto.nome.trim() } : {}),
        ...(dto.cor !== undefined ? { cor: normalizeCor(dto.cor) } : {}),
        ...(dto.construtoraId !== undefined
          ? { construtoraId: dto.construtoraId }
          : {}),
        ...(dto.localidadeId !== undefined
          ? { localidadeId: localidade?.id ?? null }
          : {}),
        ...(dto.cidade !== undefined
          ? { cidade: dto.cidade?.trim() || null }
          : localidade
            ? { cidade: localidade.nome }
            : dto.localidadeId === null
              ? { cidade: null }
              : {}),
        ...(dto.endereco !== undefined
          ? { endereco: dto.endereco?.trim() || null }
          : {}),
        ...(dto.tipo !== undefined ? { tipo: dto.tipo?.trim() || null } : {}),
        ...(dto.categoriaSiteId !== undefined
          ? {
              categoriaSiteId: await this.resolveCategoriaSiteId(
                row.tenantId,
                dto.categoriaSiteId,
              ),
            }
          : {}),
        ...(dto.status !== undefined
          ? { status: dto.status?.trim() || null }
          : {}),
        ...(dto.previsaoEntrega !== undefined
          ? { previsaoEntrega: this.toDate(dto.previsaoEntrega) }
          : {}),
        ...(dto.tags !== undefined ? { tags: this.normalizeTags(dto.tags) } : {}),
        ...(dto.observacao !== undefined
          ? { observacao: dto.observacao?.trim() || null }
          : {}),
        ...(dto.quartos !== undefined
          ? { quartos: dto.quartos }
          : aplicarCatalogo
            ? { quartos: catalogo.quartos }
            : {}),
        ...(dto.banheiros !== undefined
          ? { banheiros: dto.banheiros }
          : aplicarCatalogo
            ? { banheiros: catalogo.banheiros }
            : {}),
        ...(dto.vagas !== undefined
          ? { vagas: dto.vagas }
          : aplicarCatalogo
            ? { vagas: catalogo.vagas }
            : {}),
        ...(dto.valorReferencia !== undefined
          ? { valorReferencia: dto.valorReferencia }
          : aplicarCatalogo
            ? { valorReferencia: catalogo.valorReferencia }
            : {}),
        ...(dto.iptu !== undefined ? { iptu: dto.iptu } : {}),
        ...(dto.valorCondominio !== undefined
          ? { valorCondominio: dto.valorCondominio }
          : {}),
        ...(dto.rendaAPartirDe !== undefined
          ? { rendaAPartirDe: dto.rendaAPartirDe }
          : {}),
        ...(dto.areaM2 !== undefined
          ? { areaM2: dto.areaM2 }
          : aplicarCatalogo
            ? { areaM2: catalogo.areaM2 }
            : {}),
        ...(dto.externalUrl !== undefined
          ? { externalUrl: dto.externalUrl?.trim() || null }
          : {}),
        ...(dto.ativo !== undefined ? { ativo: dto.ativo } : {}),
        ...(dto.visivelNoSite !== undefined
          ? { visivelNoSite: dto.visivelNoSite }
          : {}),
        ...(vitrine !== undefined
          ? {
              vitrine:
                vitrine === null
                  ? Prisma.JsonNull
                  : (vitrine as Prisma.InputJsonValue),
            }
          : {}),
      },
      select: empreendimentoSelect,
    });
    if (updated.imovel?.id) {
      await this.prisma.imovel.update({
        where: { id: updated.imovel.id },
        data: {
          ...(dto.cidade !== undefined
            ? { cidade: dto.cidade?.trim() ?? "" }
            : {}),
          ...(dto.quartos !== undefined ? { quartos: dto.quartos } : {}),
          ...(dto.banheiros !== undefined ? { banheiros: dto.banheiros } : {}),
          ...(dto.vagas !== undefined ? { vagas: dto.vagas } : {}),
          ...(dto.areaM2 !== undefined ? { area: dto.areaM2 } : {}),
          ...(dto.observacao !== undefined
            ? { observacoes: dto.observacao?.trim() ?? "" }
            : {}),
        },
      });
    }
    if (shouldRematch && updated.ativo) {
      void this.matching
        .runAfterEmpreendimentoChange(updated.id, row.tenantId)
        .catch(() => undefined);
    }
    return this.present(updated);
  }

  async uploadImagem(
    id: string,
    rawFile: Express.Multer.File | undefined,
    requester: AuthenticatedUser,
  ) {
    this.assertCanManage(requester);
    const row = await this.findRow(id, requester);
    const current = resolveEmpreendimentoImages(row);
    if (current.length >= EMPREENDIMENTO_MAX_IMAGES) {
      throw new BadRequestException(
        `Cada empreendimento pode ter no máximo ${EMPREENDIMENTO_MAX_IMAGES} imagens.`,
      );
    }
    const file = this.media.requireFile(rawFile);
    const uploaded = await this.media.uploadImage({
      buffer: file.buffer,
      mimetype: file.mimetype,
      folder: this.media.folder(row.tenantId, "empreendimentos", row.id),
      maxWidth: 1920,
      maxHeight: 1280,
    });
    const next = [...current, uploaded];
    return this.persistImagens(row.id, next);
  }

  async uploadPlanta(
    id: string,
    rawFile: Express.Multer.File | undefined,
    requester: AuthenticatedUser,
  ) {
    this.assertCanManage(requester);
    const row = await this.findRow(id, requester);
    const file = this.media.requireFile(rawFile);
    const uploaded = await this.media.uploadImage({
      buffer: file.buffer,
      mimetype: file.mimetype,
      folder: this.media.folder(row.tenantId, 'empreendimentos', row.id),
      maxWidth: 1920,
      maxHeight: 1920,
    });
    return { url: uploaded.url };
  }

  async uploadBook(
    id: string,
    rawFile: Express.Multer.File | undefined,
    requester: AuthenticatedUser,
  ) {
    this.assertCanManage(requester);
    const row = await this.findRow(id, requester);
    if (!rawFile?.buffer?.length) {
      throw new BadRequestException("Envie o PDF do book.");
    }
    const name = (rawFile.originalname || "").toLowerCase();
    const mime = (rawFile.mimetype || "").toLowerCase();
    if (mime !== "application/pdf" && !name.endsWith(".pdf")) {
      throw new BadRequestException("O book precisa ser um arquivo PDF.");
    }
    const uploaded = await this.media.uploadRaw({
      buffer: rawFile.buffer,
      mimetype: "application/pdf",
      filename: rawFile.originalname || "book.pdf",
      folder: this.media.folder(row.tenantId, "empreendimentos", row.id),
    });
    return { url: uploaded.url };
  }

  async removeImagem(
    id: string,
    index: number,
    requester: AuthenticatedUser,
  ) {
    this.assertCanManage(requester);
    const row = await this.findRow(id, requester);
    const current = resolveEmpreendimentoImages(row);
    if (index < 0 || index >= current.length) {
      throw new NotFoundException("Imagem não encontrada.");
    }
    const [removed] = current.splice(index, 1);
    await this.media.destroy(removed?.publicId);
    return this.persistImagens(row.id, current);
  }

  async remove(id: string, requester: AuthenticatedUser) {
    this.assertCanRemove(requester);
    const row = await this.findRow(id, requester);
    await this.media.destroyMany(
      resolveEmpreendimentoImages(row).map((image) => image.publicId),
    );
    await this.prisma.empreendimento.delete({ where: { id } });
    return { ok: true };
  }

  private persistImagens(id: string, images: StoredImage[]) {
    return this.prisma.empreendimento
      .update({
        where: { id },
        data: {
          imagens: serializeStoredImages(images),
          imagemUrl: images[0]?.url ?? null,
        },
        select: empreendimentoSelect,
      })
      .then((item) => this.present(item));
  }

  private async attachMatchResumo<
    T extends { id: string },
  >(
    items: Array<
      T & {
        matchTotal?: number;
        matchMuitoCompativeis?: number;
        matchInteressePrevio?: number;
        matchComputedAt?: string | null;
      }
    >,
  ) {
    if (items.length === 0) return items;
    try {
      const rows = await this.prisma.empreendimento.findMany({
        where: { id: { in: items.map((item) => item.id) } },
        select: {
          id: true,
          matchTotal: true,
          matchMuitoCompativeis: true,
          matchInteressePrevio: true,
          matchComputedAt: true,
        },
      });
      const byId = new Map(rows.map((row) => [row.id, row]));
      return items.map((item) => {
        const row = byId.get(item.id);
        return {
          ...item,
          matchTotal: row?.matchTotal ?? 0,
          matchMuitoCompativeis: row?.matchMuitoCompativeis ?? 0,
          matchInteressePrevio: row?.matchInteressePrevio ?? 0,
          matchComputedAt: row?.matchComputedAt
            ? row.matchComputedAt.toISOString()
            : null,
        };
      });
    } catch {
      return items.map((item) => ({
        ...item,
        matchTotal: item.matchTotal ?? 0,
        matchMuitoCompativeis: item.matchMuitoCompativeis ?? 0,
        matchInteressePrevio: item.matchInteressePrevio ?? 0,
        matchComputedAt: item.matchComputedAt ?? null,
      }));
    }
  }

  private present(
    item: EmpreendimentoRow,
    opts: { capaOnly?: boolean } = {},
  ) {
    const stored = resolveEmpreendimentoImages(item);
    const { tenantId: _tenantId, previsaoEntrega, vitrine, imovel, ...rest } = item;
    const capa = stored[0]?.url ?? null;
    const imagens = stored.map((image) => image.largeUrl || image.url);
    return {
      ...rest,
      imovelId: imovel?.id ?? null,
      vitrine: aplicarValorM2NaVitrine(
        normalizeEmpreendimentoVitrine(vitrine),
        item.valorReferencia,
        item.areaM2,
      ),
      previsaoEntrega: previsaoEntrega
        ? previsaoEntrega.toISOString().slice(0, 10)
        : null,
      matchTotal: 0,
      matchMuitoCompativeis: 0,
      matchInteressePrevio: 0,
      matchComputedAt: null as string | null,
      imagens: opts.capaOnly ? (capa ? [capa] : []) : imagens,
      imagemUrl: capa,
    };
  }

  private toVitrineJson(value: unknown) {
    const next = normalizeEmpreendimentoVitrine(value);
    return next === null ? Prisma.JsonNull : next;
  }

  private normalizeTags(tags?: string[] | null) {
    if (!tags) return [];
    const seen = new Set<string>();
    const next: string[] = [];
    for (const tag of tags) {
      const label = tag.trim();
      if (!label) continue;
      const key = label.toLocaleLowerCase("pt-BR");
      if (seen.has(key)) continue;
      seen.add(key);
      next.push(label);
    }
    return next;
  }

  private toDate(value?: string | null) {
    if (value === undefined) return undefined;
    if (!value) return null;
    const date = new Date(`${value.slice(0, 10)}T00:00:00.000Z`);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  private async resolveLocalidade(
    tenantId: string,
    localidadeId?: string | null,
  ) {
    if (!localidadeId) return null;
    const localidade = await this.prisma.localidade.findFirst({
      where: { id: localidadeId, tenantId },
      select: { id: true, nome: true },
    });
    if (!localidade) {
      throw new NotFoundException("Localidade não encontrada.");
    }
    return localidade;
  }

  private assertCanRemove(requester: AuthenticatedUser) {
    if (!requesterHasModuleVerb(requester, "imoveis", "delete")) {
      throw new ForbiddenException(
        "Você não tem permissão para remover imóveis.",
      );
    }
  }

  async importar(dto: ImportarImoveisDto, requester: AuthenticatedUser) {
    this.assertCanCreate(requester);
    const tenantId = requireTenantId(requester);
    const [construtoras, corretores] = await Promise.all([
      this.prisma.construtora.findMany({
        where: { tenantId },
        select: { id: true, codigo: true },
      }),
      this.prisma.user.findMany({
        where: { tenantId },
        select: { id: true, codigo: true },
      }),
    ]);
    const construtoraPorCodigo = new Map(
      construtoras
        .filter((item) => parseConstrutoraCodigo(item.codigo))
        .map((item) => [item.codigo.toUpperCase(), item.id]),
    );
    const corretorPorCodigo = new Map(
      corretores
        .filter((item) => parseUserCodigo(item.codigo))
        .map((item) => [item.codigo.toUpperCase(), item.id]),
    );

    const criados: string[] = [];
    const erros: Array<{ linha: number; mensagem: string }> = [];
    for (const [index, linha] of dto.itens.entries()) {
      const numero = index + 2;
      const nome = linha.nome.trim();
      const codigoConstrutora = linha.construtora.trim().toUpperCase();
      const codigoCorretor = linha.corretor.trim().toUpperCase();
      const construtoraId = construtoraPorCodigo.get(codigoConstrutora);
      const corretorId = corretorPorCodigo.get(codigoCorretor);
      if (!nome) {
        erros.push({ linha: numero, mensagem: "Informe o nome do imóvel." });
        continue;
      }
      if (!parseConstrutoraCodigo(codigoConstrutora) || !construtoraId) {
        erros.push({
          linha: numero,
          mensagem: `Construtora ${codigoConstrutora || "vazia"} não encontrada. Use o identificador CST.`,
        });
        continue;
      }
      if (!parseUserCodigo(codigoCorretor) || !corretorId) {
        erros.push({
          linha: numero,
          mensagem: `Corretor ${codigoCorretor || "vazio"} não encontrado. Use o identificador USR.`,
        });
        continue;
      }
      const created = await this.prisma.empreendimento.create({
        data: {
          tenantId,
          nome,
          construtoraId,
          corretorId,
          cidade: linha.cidade?.trim() || null,
          endereco: linha.endereco?.trim() || null,
          tipo: linha.tipo?.trim() || null,
          externalKey: `planilha-${this.slugify(nome) || "imovel"}-${Date.now()}-${index}`,
          ativo: true,
          visivelNoSite: true,
        },
        select: { id: true },
      });
      criados.push(created.id);
    }
    return { criados: criados.length, erros };
  }

  private assertCanManage(requester: AuthenticatedUser) {
    if (!requesterHasModuleVerb(requester, "imoveis", "edit")) {
      throw new ForbiddenException(
        "Você não tem permissão para editar imóveis.",
      );
    }
  }

  private assertCanCreate(requester: AuthenticatedUser) {
    if (!requesterHasModuleVerb(requester, "imoveis", "create")) {
      throw new ForbiddenException(
        "Você não tem permissão para cadastrar imóveis.",
      );
    }
  }

  private async resolveCategoriaSiteId(
    tenantId: string,
    categoriaSiteId: string | null | undefined,
  ) {
    if (!categoriaSiteId) return null;
    const categoria = await this.prisma.categoriaSite.findFirst({
      where: { id: categoriaSiteId, tenantId, ativo: true },
      select: { id: true },
    });
    if (!categoria) throw new NotFoundException("Categoria não encontrada.");
    return categoria.id;
  }

  async listCategorias(requester: AuthenticatedUser) {
    const tenantId = requireTenantId(requester);
    return this.prisma.categoriaSite.findMany({
      where: { tenantId },
      orderBy: [{ sortOrder: "asc" }, { nome: "asc" }],
    });
  }

  private async listCategoriasPublicas(tenantId: string) {
    const rows = await this.prisma.categoriaSite.findMany({
      where: { tenantId, ativo: true },
      orderBy: [{ sortOrder: "asc" }, { nome: "asc" }],
      select: {
        id: true,
        nome: true,
        slug: true,
        descricao: true,
        icone: true,
        capaUrl: true,
      },
    });
    return rows;
  }

  async createCategoria(
    body: { nome: string; descricao?: string; icone?: string },
    requester: AuthenticatedUser,
  ) {
    this.assertCanCreate(requester);
    const tenantId = requireTenantId(requester);
    const nome = body.nome.trim();
    if (nome.length < 2) throw new BadRequestException("Informe o nome da categoria.");
    const slug = await this.uniqueCategoriaSlug(tenantId, this.slugify(nome) || "categoria");
    const count = await this.prisma.categoriaSite.count({ where: { tenantId } });
    return this.prisma.categoriaSite.create({
      data: {
        tenantId,
        nome,
        slug,
        descricao: body.descricao?.trim() ?? "",
        icone: this.normalizeIcone(body.icone),
        sortOrder: count,
      },
    });
  }

  async updateCategoria(
    id: string,
    body: { nome?: string; descricao?: string; icone?: string; ativo?: boolean },
    requester: AuthenticatedUser,
  ) {
    this.assertCanCreate(requester);
    const tenantId = requireTenantId(requester);
    const current = await this.prisma.categoriaSite.findFirst({
      where: { id, tenantId },
    });
    if (!current) throw new NotFoundException("Categoria não encontrada.");
    const nome = body.nome?.trim();
    return this.prisma.categoriaSite.update({
      where: { id },
      data: {
        ...(nome ? { nome, slug: await this.uniqueCategoriaSlug(tenantId, this.slugify(nome) || current.slug, id) } : {}),
        ...(body.descricao !== undefined ? { descricao: body.descricao.trim() } : {}),
        ...(body.icone !== undefined ? { icone: this.normalizeIcone(body.icone) } : {}),
        ...(body.ativo !== undefined ? { ativo: body.ativo } : {}),
      },
    });
  }

  async removeCategoria(id: string, requester: AuthenticatedUser) {
    this.assertCanCreate(requester);
    const tenantId = requireTenantId(requester);
    const current = await this.prisma.categoriaSite.findFirst({
      where: { id, tenantId },
      select: { id: true, capaPublicId: true },
    });
    if (!current) throw new NotFoundException("Categoria não encontrada.");
    if (current.capaPublicId) {
      await this.media.destroy(current.capaPublicId).catch(() => undefined);
    }
    await this.prisma.categoriaSite.delete({ where: { id } });
    return { ok: true };
  }

  async uploadCapaCategoria(
    id: string,
    rawFile: Express.Multer.File | undefined,
    requester: AuthenticatedUser,
  ) {
    this.assertCanCreate(requester);
    const tenantId = requireTenantId(requester);
    const current = await this.prisma.categoriaSite.findFirst({
      where: { id, tenantId },
    });
    if (!current) throw new NotFoundException("Categoria não encontrada.");
    const file = this.media.requireFile(rawFile);
    const uploaded = await this.media.uploadImage({
      buffer: file.buffer,
      mimetype: file.mimetype,
      folder: this.media.folder(tenantId, "categorias-site", id),
      maxWidth: 1600,
      maxHeight: 1000,
    });
    if (current.capaPublicId) {
      await this.media.destroy(current.capaPublicId).catch(() => undefined);
    }
    return this.prisma.categoriaSite.update({
      where: { id },
      data: { capaUrl: uploaded.url, capaPublicId: uploaded.publicId },
    });
  }

  private normalizeIcone(value: string | undefined) {
    const icones = ["home", "trending", "gavel", "building", "key", "map", "bed", "sun"];
    return value && icones.includes(value) ? value : "home";
  }

  private async uniqueCategoriaSlug(tenantId: string, base: string, ignoreId?: string) {
    let slug = base || "categoria";
    let n = 2;
    while (
      await this.prisma.categoriaSite.findFirst({
        where: { tenantId, slug, ...(ignoreId ? { NOT: { id: ignoreId } } : {}) },
        select: { id: true },
      })
    ) {
      slug = `${base}-${n}`;
      n += 1;
    }
    return slug;
  }

  private slugify(value: string): string {
    return value
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80);
  }
}
