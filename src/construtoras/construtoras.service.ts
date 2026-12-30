import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma, Role, CatalogType } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { AuthenticatedUser } from "../common/types/authenticated-user";
import { requireTenantId } from "../common/utils/tenant";
import { requesterHasModuleVerb } from "../common/utils/user-permissions";
import { prismaTableOrderBy } from "../common/utils/table-sort";
import {
  isStatusVendido,
  status2VendidoWhere,
  documentacaoVendaNoPeriodoWhere,
  documentacaoVinculadaAoCorretorWhere,
} from "../common/utils/documentacao-status";
import { vgvCreditadoParaUsuarios } from "../documentacao/venda-participacao.util";
import { isCorretorLike } from "../common/utils/roles";
import { TeamScopeService } from "../equipes/team-scope.service";
import { QueryConstrutorasDto } from "./dto/query-construtoras.dto";
import { CreateConstrutoraDto } from "./dto/create-construtora.dto";
import { UpdateConstrutoraDto } from "./dto/update-construtora.dto";
import { ImportarConstrutorasDto } from "./dto/importar-construtoras.dto";
import { nationalPhoneDigits } from "../common/utils/phone";
import { MediaService } from "../media/media.service";
import { nextConstrutoraCodigo } from "../common/utils/construtora-codigo";
import {
  janelaPeriodoBrasil,
  type PeriodoGranularidade,
} from "../common/utils/periodo-brasil";

const construtoraSelect = {
  id: true,
  nome: true,
  codigo: true,
  cor: true,
  contato: true,
  email: true,
  endereco: true,
  cep: true,
  viabilizadorNome: true,
  viabilizadorContato: true,
  cca: true,
  ccas: true,
  driveFolderUrl: true,
  logoUrl: true,
  logoPublicId: true,
  createdAt: true,
  updatedAt: true,
  localidades: {
    select: { id: true, nome: true },
    orderBy: { nome: "asc" as const },
  },
  _count: { select: { empreendimentos: true, documentacoes: true } },
} as const;

function normalizeCor(cor?: string | null): string | null {
  if (cor == null) return null;
  const trimmed = cor.trim();
  return trimmed ? trimmed : null;
}

function normalizeDriveFolderUrl(url?: string | null): string | null {
  if (url == null) return null;
  const trimmed = url.trim();
  return trimmed ? trimmed : null;
}

function normalizeCep(cep?: string | null): string | null {
  if (cep == null) return null;
  const digits = cep.replace(/\D/g, "");
  if (!digits) return null;
  if (digits.length !== 8) {
    throw new BadRequestException("Informe um CEP com 8 dígitos.");
  }
  return `${digits.slice(0, 5)}-${digits.slice(5)}`;
}

function isValidBrPhone(value: string): boolean {
  const digits = nationalPhoneDigits(value);
  if (digits.length < 10 || digits.length > 11) return false;
  const ddd = Number(digits.slice(0, 2));
  if (ddd < 11 || ddd > 99) return false;
  if (digits.length === 11 && digits[2] !== "9") return false;
  return true;
}

function nomeKey(nome: string) {
  return nome.trim().toLocaleLowerCase("pt-BR");
}

function periodoBrasil(
  mes?: number,
  ano?: number,
  granularidade?: PeriodoGranularidade,
) {
  if (mes == null && ano == null && !granularidade) return null;
  return janelaPeriodoBrasil({ mes, ano, granularidade }).atual;
}

function isoDateOnly(value: Date | null | undefined) {
  if (!value) return null;
  return value.toISOString().slice(0, 10);
}

function resolveConstrutoraId(doc: {
  construtoraId: string | null;
  empreendimento: { construtoraId: string | null } | null;
  lead: { construtoraId: string | null } | null;
}) {
  return (
    doc.construtoraId ??
    doc.empreendimento?.construtoraId ??
    doc.lead?.construtoraId ??
    null
  );
}

@Injectable()
export class ConstrutorasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly teamScope: TeamScopeService,
    private readonly media: MediaService,
  ) {}

  async list(query: QueryConstrutorasDto, requester: AuthenticatedUser) {
    const tenantId = requireTenantId(requester);
    const AND: Prisma.ConstrutoraWhereInput[] = [{ tenantId }];
    if (query.localidadeId) {
      AND.push({
        localidades: { some: { id: query.localidadeId } },
      });
    }
    if (query.search) {
      AND.push({
        nome: { contains: query.search, mode: "insensitive" },
      });
    }
    if (query.comDrive) {
      AND.push({ driveFolderUrl: { not: null } });
      AND.push({ NOT: { driveFolderUrl: "" } });
    }
    const items = await this.prisma.construtora.findMany({
      where: { AND },
      select: construtoraSelect,
      orderBy: prismaTableOrderBy(query.sort, "nome"),
    });
    if (!this.canViewVendas(requester)) {
      return items.map((item) => this.expose(item, requester));
    }
    const vendasMap = await this.vendasTotaisPorConstrutora(
      tenantId,
      items.map((item) => item.id),
      isCorretorLike(requester.role) ? [requester.id] : null,
    );
    return items.map((item) => {
      const totais = vendasMap.get(item.id) ?? { vendas: 0, vgv: 0 };
      return this.expose(
        { ...item, vendas: totais.vendas, vgv: totais.vgv },
        requester,
      );
    });
  }

  async findOne(id: string, requester: AuthenticatedUser) {
    const tenantId = requireTenantId(requester);
    const item = await this.prisma.construtora.findFirst({
      where: { id, tenantId },
      select: construtoraSelect,
    });
    if (!item) throw new NotFoundException("Construtora não encontrada.");
    if (!this.canViewVendas(requester)) {
      return this.expose(item, requester);
    }
    const vendasMap = await this.vendasTotaisPorConstrutora(
      tenantId,
      [item.id],
      isCorretorLike(requester.role) ? [requester.id] : null,
    );
    const totais = vendasMap.get(item.id) ?? { vendas: 0, vgv: 0 };
    return this.expose(
      { ...item, vendas: totais.vendas, vgv: totais.vgv },
      requester,
    );
  }

  async listVendas(
    id: string,
    requester: AuthenticatedUser,
    periodo?: {
      mes?: number;
      ano?: number;
      granularidade?: PeriodoGranularidade;
    },
  ) {
    this.assertCanViewVendas(requester);
    const tenantId = requireTenantId(requester);
    const construtora = await this.prisma.construtora.findFirst({
      where: { id, tenantId },
      select: { id: true, nome: true, cor: true },
    });
    if (!construtora) {
      throw new NotFoundException("Construtora não encontrada.");
    }

    const visibleIds = await this.teamScope.getVisibleCorretorIds(requester);
    const janela = periodoBrasil(
      periodo?.mes,
      periodo?.ano,
      periodo?.granularidade,
    );
    const rows = await this.prisma.documentacao.findMany({
      where: {
        tenantId,
        AND: [
          status2VendidoWhere(),
          ...(janela ? [documentacaoVendaNoPeriodoWhere(janela)] : []),
        ],
        OR: [
          { construtoraId: id },
          { construtoraId: null, empreendimento: { construtoraId: id } },
          {
            construtoraId: null,
            empreendimentoId: null,
            lead: { construtoraId: id },
          },
        ],
      },
      select: {
        id: true,
        nome: true,
        vgv: true,
        dataVenda: true,
        createdAt: true,
        status2: true,
        construtoraId: true,
        corretor: {
          select: {
            id: true,
            name: true,
            creci: true,
            equipe: { select: { gerente: { select: { name: true } } } },
          },
        },
        gerente: { select: { name: true } },
        empreendimento: {
          select: { nome: true, construtoraId: true },
        },
        lead: {
          select: {
            construtoraId: true,
            corretor: {
              select: {
                id: true,
                name: true,
                creci: true,
                equipe: { select: { gerente: { select: { name: true } } } },
              },
            },
            propostas: {
              where: { clienteCpf: { not: null } },
              select: { clienteCpf: true },
              orderBy: { updatedAt: "desc" },
              take: 1,
            },
          },
        },
      },
      orderBy: [{ dataVenda: "desc" }, { createdAt: "desc" }],
    });

    const items = rows
      .filter((row) => isStatusVendido(row.status2))
      .filter((row) => resolveConstrutoraId(row) === id)
      .map((row) => {
        const corretor = row.corretor ?? row.lead?.corretor;
        return {
          id: row.id,
          corretorId: corretor?.id ?? null,
          corretor: corretor?.name ?? "—",
          creci: corretor?.creci ?? null,
          gerente:
            row.gerente?.name ??
            corretor?.equipe?.gerente?.name ??
            null,
          empreendimento: row.empreendimento?.nome ?? null,
          vgv: row.vgv ?? 0,
          cliente: row.nome,
          clienteCpf: row.lead?.propostas[0]?.clienteCpf ?? null,
          dataVenda: isoDateOnly(row.dataVenda ?? row.createdAt),
        };
      })
      .filter((row) => {
        if (visibleIds === null) return true;
        if (!row.corretorId) return false;
        return visibleIds.includes(row.corretorId);
      });

    const corretores = new Set(
      items.map((item) => item.corretorId).filter(Boolean),
    );
    return {
      construtora,
      totais: {
        vendas: items.length,
        vgv: items.reduce((sum, item) => sum + item.vgv, 0),
        corretores: corretores.size,
      },
      items,
    };
  }

  async create(dto: CreateConstrutoraDto, requester: AuthenticatedUser) {
    this.assertCanCreate(requester);
    const tenantId = requireTenantId(requester);
    await this.assertNomeUnico(tenantId, dto.nome);
    const localidadeIds = await this.resolveLocalidadeIds(
      tenantId,
      dto.localidadeIds,
    );
    return this.prisma.construtora.create({
      data: {
        tenantId,
        nome: dto.nome.trim(),
        codigo: await nextConstrutoraCodigo(this.prisma, tenantId),
        cor: normalizeCor(dto.cor),
        contato: dto.contato?.trim() || null,
        email: dto.email?.trim() || null,
        endereco: dto.endereco?.trim() || null,
        cep: normalizeCep(dto.cep),
        viabilizadorNome: dto.viabilizadorNome?.trim() || null,
        viabilizadorContato: dto.viabilizadorContato?.trim() || null,
        ...this.ccaData(
          await this.resolveCcas(tenantId, this.ccaLabels(dto.ccas, dto.cca)),
        ),
        driveFolderUrl: normalizeDriveFolderUrl(dto.driveFolderUrl),
        ...(localidadeIds !== undefined
          ? { localidades: { connect: localidadeIds.map((id) => ({ id })) } }
          : {}),
      },
      select: construtoraSelect,
    }).then((item) => this.expose(item, requester));
  }

  async uploadLogo(
    id: string,
    rawFile: Express.Multer.File | undefined,
    requester: AuthenticatedUser,
  ) {
    this.assertCanManage(requester);
    const tenantId = requireTenantId(requester);
    const row = await this.prisma.construtora.findFirst({
      where: { id, tenantId },
      select: construtoraSelect,
    });
    if (!row) throw new NotFoundException("Construtora não encontrada.");
    const file = this.media.requireFile(rawFile);
    const uploaded = await this.media.uploadImage({
      buffer: file.buffer,
      mimetype: file.mimetype,
      folder: this.media.folder(tenantId, "construtoras", id),
      maxWidth: 800,
      maxHeight: 800,
    });
    await this.media.destroy(row.logoPublicId);
    return this.prisma.construtora
      .update({
        where: { id },
        data: { logoUrl: uploaded.url, logoPublicId: uploaded.publicId },
        select: construtoraSelect,
      })
      .then((item) => this.expose(item, requester));
  }

  async removeLogo(id: string, requester: AuthenticatedUser) {
    this.assertCanManage(requester);
    const tenantId = requireTenantId(requester);
    const row = await this.prisma.construtora.findFirst({
      where: { id, tenantId },
      select: construtoraSelect,
    });
    if (!row) throw new NotFoundException("Construtora não encontrada.");
    await this.media.destroy(row.logoPublicId);
    return this.prisma.construtora
      .update({
        where: { id },
        data: { logoUrl: null, logoPublicId: null },
        select: construtoraSelect,
      })
      .then((item) => this.expose(item, requester));
  }

  async update(
    id: string,
    dto: UpdateConstrutoraDto,
    requester: AuthenticatedUser,
  ) {
    this.assertCanManage(requester);
    await this.findOne(id, requester);
    const tenantId = requireTenantId(requester);
    if (dto.nome !== undefined) {
      await this.assertNomeUnico(tenantId, dto.nome, id);
    }
    const localidadeIds = await this.resolveLocalidadeIds(
      tenantId,
      dto.localidadeIds,
    );
    const ccaLabels = this.ccaLabels(dto.ccas, dto.cca);
    const ccas =
      dto.ccas !== undefined || dto.cca !== undefined
        ? await this.resolveCcas(tenantId, ccaLabels)
        : undefined;
    return this.prisma.construtora.update({
      where: { id },
      data: {
        ...(dto.nome !== undefined ? { nome: dto.nome.trim() } : {}),
        ...(dto.cor !== undefined ? { cor: normalizeCor(dto.cor) } : {}),
        ...(dto.contato !== undefined
          ? { contato: dto.contato?.trim() || null }
          : {}),
        ...(dto.email !== undefined
          ? { email: dto.email?.trim() || null }
          : {}),
        ...(dto.endereco !== undefined
          ? { endereco: dto.endereco?.trim() || null }
          : {}),
        ...(dto.cep !== undefined ? { cep: normalizeCep(dto.cep) } : {}),
        ...(dto.viabilizadorNome !== undefined
          ? { viabilizadorNome: dto.viabilizadorNome?.trim() || null }
          : {}),
        ...(dto.viabilizadorContato !== undefined &&
        requester.role !== Role.corretor
          ? { viabilizadorContato: dto.viabilizadorContato?.trim() || null }
          : {}),
        ...(ccas !== undefined ? this.ccaData(ccas) : {}),
        ...(dto.driveFolderUrl !== undefined
          ? { driveFolderUrl: normalizeDriveFolderUrl(dto.driveFolderUrl) }
          : {}),
        ...(localidadeIds !== undefined
          ? { localidades: { set: localidadeIds.map((id) => ({ id })) } }
          : {}),
      },
      select: construtoraSelect,
    }).then((item) => this.expose(item, requester));
  }

  async importar(dto: ImportarConstrutorasDto, requester: AuthenticatedUser) {
    this.assertCanCreate(requester);
    const tenantId = requireTenantId(requester);
    const [existentes, ccas] = await Promise.all([
      this.prisma.construtora.findMany({
        where: { tenantId },
        select: { nome: true },
      }),
      this.prisma.catalogItem.findMany({
        where: { tenantId, type: CatalogType.cca, active: true },
        select: { label: true },
      }),
    ]);
    const nomes = new Set(existentes.map((item) => nomeKey(item.nome)));
    const ccaPorLabel = new Map(
      ccas.map((item) => [item.label.trim().toLocaleLowerCase("pt-BR"), item.label]),
    );
    const vistos = new Set<string>();
    const criados: string[] = [];
    const erros: Array<{ linha: number; mensagem: string }> = [];

    for (const [index, linha] of dto.itens.entries()) {
      const numero = index + 2;
      const nome = linha.nome?.trim() ?? "";
      if (nome.length < 2) {
        erros.push({
          linha: numero,
          mensagem: "Informe o nome da construtora com ao menos 2 caracteres.",
        });
        continue;
      }
      const chave = nomeKey(nome);
      if (vistos.has(chave)) {
        erros.push({
          linha: numero,
          mensagem: `O nome "${nome}" está repetido na planilha.`,
        });
        continue;
      }
      if (nomes.has(chave)) {
        erros.push({
          linha: numero,
          mensagem: `Já existe uma construtora chamada "${nome}".`,
        });
        continue;
      }

      const telefone = linha.telefone?.trim() || "";
      if (telefone && !isValidBrPhone(telefone)) {
        erros.push({
          linha: numero,
          mensagem: "Telefone inválido. Use DDD e o número, ex.: (81) 99999-9999.",
        });
        continue;
      }
      const email = linha.email?.trim() || "";
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        erros.push({
          linha: numero,
          mensagem: "E-mail inválido.",
        });
        continue;
      }
      const contato = linha.contato?.trim() || "";
      if (contato && !isValidBrPhone(contato)) {
        erros.push({
          linha: numero,
          mensagem:
            "Contato do viabilizador inválido. Use DDD e o número, ex.: (81) 99999-9999.",
        });
        continue;
      }

      let cep: string | null = null;
      try {
        cep = normalizeCep(linha.cep);
      } catch {
        erros.push({ linha: numero, mensagem: "CEP inválido. Use 8 dígitos." });
        continue;
      }

      const ccaInformado = linha.cca?.trim() || "";
      const ccasLinha: string[] = [];
      let ccaInvalido = "";
      if (ccaInformado) {
        for (const parte of ccaInformado.split(/[;,]/)) {
          const pedido = parte.trim();
          if (!pedido) continue;
          const encontrado =
            ccaPorLabel.get(pedido.toLocaleLowerCase("pt-BR")) ?? null;
          if (!encontrado) {
            ccaInvalido = pedido;
            break;
          }
          if (!ccasLinha.includes(encontrado)) ccasLinha.push(encontrado);
        }
        if (ccaInvalido) {
          erros.push({
            linha: numero,
            mensagem: `CCA "${ccaInvalido}" não encontrado. Cadastre o CCA em Configurações.`,
          });
          continue;
        }
      }

      const linkBook = linha.linkBook?.trim() || "";
      if (linkBook && !/^https:\/\//i.test(linkBook)) {
        erros.push({
          linha: numero,
          mensagem: "O link do book deve ser uma URL https válida.",
        });
        continue;
      }

      try {
        const created = await this.prisma.construtora.create({
          data: {
            tenantId,
            nome,
            codigo: await nextConstrutoraCodigo(this.prisma, tenantId),
            contato: telefone || null,
            email: email || null,
            endereco: linha.endereco?.trim() || null,
            cep,
            viabilizadorNome: linha.viabilizador?.trim() || null,
            viabilizadorContato:
              requester.role === Role.corretor ? null : contato || null,
            ...this.ccaData(ccasLinha),
            driveFolderUrl: linkBook || null,
          },
          select: { id: true },
        });
        vistos.add(chave);
        nomes.add(chave);
        criados.push(created.id);
      } catch {
        erros.push({
          linha: numero,
          mensagem: `Não foi possível cadastrar "${nome}".`,
        });
      }
    }

    return { criados: criados.length, erros };
  }

  async remove(id: string, requester: AuthenticatedUser) {
    this.assertCanDelete(requester);
    const tenantId = requireTenantId(requester);
    const row = await this.prisma.construtora.findFirst({
      where: { id, tenantId },
      select: { id: true, logoPublicId: true },
    });
    if (!row) throw new NotFoundException("Construtora não encontrada.");
    await this.media.destroy(row.logoPublicId);
    await this.prisma.construtora.delete({ where: { id } });
    return { ok: true };
  }

  private async assertNomeUnico(
    tenantId: string,
    nome: string,
    ignoreId?: string,
  ) {
    const existing = await this.prisma.construtora.findFirst({
      where: {
        tenantId,
        nome: { equals: nome.trim(), mode: "insensitive" },
        ...(ignoreId ? { id: { not: ignoreId } } : {}),
      },
      select: { id: true },
    });
    if (existing) {
      throw new BadRequestException(
        "Já existe uma construtora com este nome.",
      );
    }
  }

  private ccaLabels(
    ccas?: string[] | null,
    cca?: string | null,
  ): string[] {
    if (ccas !== undefined && ccas !== null) return ccas;
    return cca?.trim() ? [cca] : [];
  }

  private ccaData(ccas: string[]) {
    return { ccas, cca: ccas[0] ?? null };
  }

  private async resolveCcas(
    tenantId: string,
    labels: string[],
  ): Promise<string[]> {
    const pedidos: string[] = [];
    const vistos = new Set<string>();
    for (const raw of labels) {
      const label = raw.trim();
      if (!label) continue;
      const chave = label.toLocaleLowerCase("pt-BR");
      if (vistos.has(chave)) continue;
      vistos.add(chave);
      pedidos.push(label);
    }
    if (pedidos.length === 0) return [];
    const itens = await this.prisma.catalogItem.findMany({
      where: { tenantId, type: CatalogType.cca, active: true },
      select: { label: true },
    });
    const porLabel = new Map(
      itens.map((item) => [
        item.label.trim().toLocaleLowerCase("pt-BR"),
        item.label,
      ]),
    );
    return pedidos.map((label) => {
      const encontrado = porLabel.get(label.toLocaleLowerCase("pt-BR"));
      if (!encontrado) {
        throw new BadRequestException(
          "CCA inválido. Cadastre o CCA em Configurações.",
        );
      }
      return encontrado;
    });
  }

  private async resolveLocalidadeIds(
    tenantId: string,
    ids?: string[],
  ): Promise<string[] | undefined> {
    if (ids === undefined) return undefined;
    const unique = [...new Set(ids)];
    if (unique.length === 0) return [];
    const found = await this.prisma.localidade.findMany({
      where: { tenantId, id: { in: unique } },
      select: { id: true },
    });
    if (found.length !== unique.length) {
      throw new NotFoundException(
        "Uma ou mais localidades são inválidas para esta imobiliária.",
      );
    }
    return unique;
  }

  private async vendasTotaisPorConstrutora(
    tenantId: string,
    ids: string[],
    corretorIds?: string[] | null,
  ) {
    const totais = new Map<string, { vendas: number; vgv: number }>();
    if (ids.length === 0) return totais;
    const idSet = new Set(ids);
    const rows = await this.prisma.documentacao.findMany({
      where: {
        tenantId,
        AND: [
          status2VendidoWhere(),
          ...(corretorIds
            ? [documentacaoVinculadaAoCorretorWhere(corretorIds)]
            : []),
        ],
        OR: [
          { construtoraId: { in: ids } },
          {
            construtoraId: null,
            empreendimento: { construtoraId: { in: ids } },
          },
          {
            construtoraId: null,
            empreendimentoId: null,
            lead: { construtoraId: { in: ids } },
          },
        ],
      },
      select: {
        vgv: true,
        status2: true,
        corretorId: true,
        gerenteId: true,
        construtoraId: true,
        empreendimento: { select: { construtoraId: true } },
        lead: { select: { construtoraId: true, corretorId: true } },
        participantes: { select: { userId: true, papel: true, percentualVgv: true } },
      },
    });
    for (const row of rows) {
      if (!isStatusVendido(row.status2)) continue;
      const construtoraId = resolveConstrutoraId(row);
      if (!construtoraId || !idSet.has(construtoraId)) continue;
      const current = totais.get(construtoraId) ?? { vendas: 0, vgv: 0 };
      current.vendas += 1;
      current.vgv += vgvCreditadoParaUsuarios(
        {
          vgv: row.vgv,
          corretorId: row.corretorId,
          gerenteId: row.gerenteId,
          leadCorretorId: row.lead?.corretorId,
          participantes: row.participantes.map((item) => ({
            userId: item.userId,
            papel: item.papel,
            percentualVgv: Number(item.percentualVgv),
          })),
        },
        corretorIds ?? null,
      );
      totais.set(construtoraId, current);
    }
    return totais;
  }

  private canViewVendas(requester: AuthenticatedUser) {
    return (
      requester.role === Role.admin ||
      requester.role === Role.gerente ||
      isCorretorLike(requester.role)
    );
  }

  private assertCanViewVendas(requester: AuthenticatedUser) {
    if (!this.canViewVendas(requester)) {
      throw new ForbiddenException(
        "Você não tem permissão para ver vendas das construtoras.",
      );
    }
  }

  private expose<
    T extends {
      logoPublicId: string | null;
      viabilizadorContato: string | null;
      cca?: string | null;
      ccas?: string[] | null;
    },
  >(item: T, requester: AuthenticatedUser) {
    const { logoPublicId: _publicId, ...rest } = item;
    const ccas =
      rest.ccas && rest.ccas.length > 0
        ? rest.ccas
        : rest.cca
          ? [rest.cca]
          : [];
    return this.hideViabilizadorContatoIfNeeded(
      { ...rest, ccas, cca: ccas[0] ?? null },
      requester,
    );
  }

  private hideViabilizadorContatoIfNeeded<
    T extends { viabilizadorContato: string | null },
  >(item: T, requester: AuthenticatedUser): T {
    if (requester.role !== Role.corretor) return item;
    return { ...item, viabilizadorContato: null };
  }

  private assertCanDelete(requester: AuthenticatedUser) {
    if (!requesterHasModuleVerb(requester, "construtoras", "delete")) {
      throw new ForbiddenException(
        "Você não tem permissão para remover construtoras.",
      );
    }
  }

  private assertCanManage(requester: AuthenticatedUser) {
    if (!requesterHasModuleVerb(requester, "construtoras", "edit")) {
      throw new ForbiddenException(
        "Você não tem permissão para editar construtoras.",
      );
    }
  }

  private assertCanCreate(requester: AuthenticatedUser) {
    if (!requesterHasModuleVerb(requester, "construtoras", "create")) {
      throw new ForbiddenException(
        "Você não tem permissão para cadastrar construtoras.",
      );
    }
  }
}
