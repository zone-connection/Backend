import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  FinanceiroComissaoStatus,
  FinanceiroDespesaNatureza,
  FinanceiroMovimentoTipo,
  FinanceiroParceiroTipo,
  FinanceiroTituloStatus,
  FinanceiroTituloTipo,
  ContatoTipo,
  Prisma,
  Role,
  UserStatus,
} from "@prisma/client";
import { AuthenticatedUser } from "../common/types/authenticated-user";
import {
  isStatusVendido,
  status2VendidoWhere,
} from "../common/utils/documentacao-status";
import { resolveFinanceiroTenantId } from "../common/utils/tenant";
import { isCorretorLike } from "../common/utils/roles";
import { corretorTemVendaVinculada } from "../common/utils/corretor-venda";
import {
  hasUserModule,
  moduleGrantedBeyondRole,
} from "../common/utils/user-permissions";
import { PrismaService } from "../prisma/prisma.service";
import { calcularEncargosAtraso } from "./titulo-atraso";
import {
  montarParcelasRecebimento,
  ratearValorPelasParcelas,
  numeroDaParcelaTitulo,
  rotuloParcelaTitulo,
  statusDaParcelaComissao,
  validarParcelasRecebimento,
  valoresDasParcelas,
  vencimentoPadraoParcela,
} from "./comissao-parcelas.util";
import { BaixarTituloDto } from "./dto/baixar-titulo.dto";
import { PagarParcelaComissaoDto } from "./dto/pagar-parcela-comissao.dto";
import { CreateCategoriaDto } from "./dto/create-categoria.dto";
import { CreateComissaoDto } from "./dto/create-comissao.dto";
import { CreateComissaoVendaAvulsaDto } from "./dto/create-comissao-venda-avulsa.dto";
import { CreateDespesaDto } from "./dto/create-despesa.dto";
import { CreateDespesaTipoDto } from "./dto/create-despesa-tipo.dto";
import { CreateMovimentoDto } from "./dto/create-movimento.dto";
import { CreateParceiroDto } from "./dto/create-parceiro.dto";
import { CreateRecebimentoDto } from "./dto/create-recebimento.dto";
import { CreateRecebimentoTipoDto } from "./dto/create-recebimento-tipo.dto";
import { CreateTituloDto } from "./dto/create-titulo.dto";
import { CreateTitulosParceladoDto } from "./dto/create-titulos-parcelado.dto";
import {
  FluxoGranularidade,
  QueryFluxoCaixaDto,
} from "./dto/query-fluxo-caixa.dto";
import { QueryVisaoGeralDto } from "./dto/query-visao-geral.dto";
import { UpdateCategoriaDto } from "./dto/update-categoria.dto";
import { UpdateDespesaDto } from "./dto/update-despesa.dto";
import { UpdateComissaoDto } from "./dto/update-comissao.dto";
import { UpdateDespesaTipoDto } from "./dto/update-despesa-tipo.dto";
import { UpdateMovimentoDto } from "./dto/update-movimento.dto";
import { UpdateParceiroDto } from "./dto/update-parceiro.dto";
import { UpdateRecebimentoDto } from "./dto/update-recebimento.dto";
import { UpdateRecebimentoTipoDto } from "./dto/update-recebimento-tipo.dto";
import { UpdateTituloDto } from "./dto/update-titulo.dto";
import { UpdateTitulosGrupoDto } from "./dto/update-titulos-grupo.dto";
import { RenovarDespesasDto } from "./dto/renovar-despesas.dto";
import { RenovarRecebimentosDto } from "./dto/renovar-recebimentos.dto";
import { randomUUID } from "crypto";
import {
  papelComissaoBase,
  papelTituloParticipante,
  normalizarParticipantesVenda,
  comissaoDesatualizadaPelosParticipantes,
  fatiasDaComissaoPelosParticipantes,
  principaisDaParticipacao,
  somarFatiasPorPapel,
  validarFatiasComissao,
  validarParticipantesVenda,
  type FatiaComissaoInput,
  type ParticipanteVendaInput,
} from "../documentacao/venda-participacao.util";

const MESES_CURTOS = [
  "Jan",
  "Fev",
  "Mar",
  "Abr",
  "Mai",
  "Jun",
  "Jul",
  "Ago",
  "Set",
  "Out",
  "Nov",
  "Dez",
] as const;

const BRASIL_UTC_OFFSET_MS = 3 * 60 * 60 * 1000;

function competenciaFromIsoDate(iso: string): string {
  return iso.slice(0, 7);
}

function competenciaAtualBrasil(): string {
  const brasil = new Date(Date.now() - BRASIL_UTC_OFFSET_MS);
  const y = brasil.getUTCFullYear();
  const m = String(brasil.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

function dataFromCompetencia(competencia: string, day = 1): Date {
  const [ys, ms] = competencia.split("-");
  const y = Number(ys);
  const m = Number(ms);
  return new Date(Date.UTC(y, m - 1, day) + BRASIL_UTC_OFFSET_MS);
}

const DEFAULT_DESPESA_CATEGORIAS = ["Estrutural", "Marketing", "Operacional"];

const DEFAULT_CATEGORIAS_ENTRADA = [
  "Comissão de venda",
  "Taxa de corretagem",
  "Consultoria",
  "Outras receitas",
];

const DEFAULT_CATEGORIAS_SAIDA = [
  "Aluguel",
  "Folha de pagamento",
  "Marketing digital",
  "Software / SaaS",
  "Impostos",
  "Comissão corretor",
  "Despesas gerais",
  "Energia / utilidades",
];

function isoDateOnly(d: Date): string {
  const brasil = new Date(d.getTime() - BRASIL_UTC_OFFSET_MS);
  const y = brasil.getUTCFullYear();
  const m = String(brasil.getUTCMonth() + 1).padStart(2, "0");
  const day = String(brasil.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function ymBrasil(d: Date): string {
  return isoDateOnly(d).slice(0, 7);
}

function noPeriodoVisao(d: Date, ano: number, mes?: number): boolean {
  const ym = ymBrasil(d);
  if (mes == null) return ym.startsWith(`${ano}-`);
  return ym === `${ano}-${String(mes).padStart(2, "0")}`;
}

function slackBoundsVisao(ano: number, mes?: number) {
  // Folga de 3h para datas gravadas em UTC-3 (início/fim do mês no Brasil).
  if (mes == null) {
    return {
      gte: new Date(Date.UTC(ano, 0, 1) - BRASIL_UTC_OFFSET_MS),
      lt: new Date(Date.UTC(ano + 1, 0, 1) + BRASIL_UTC_OFFSET_MS),
    };
  }
  return {
    gte: new Date(Date.UTC(ano, mes - 1, 1) - BRASIL_UTC_OFFSET_MS),
    lt: new Date(Date.UTC(ano, mes, 1) + BRASIL_UTC_OFFSET_MS),
  };
}

function parseDayStart(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d) + BRASIL_UTC_OFFSET_MS);
}

function parseDayEnd(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1) + BRASIL_UTC_OFFSET_MS);
}

function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

function addMonthsIso(iso: string, months: number): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + months, d));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

const MESES_PARCELA = [
  "jan",
  "fev",
  "mar",
  "abr",
  "mai",
  "jun",
  "jul",
  "ago",
  "set",
  "out",
  "nov",
  "dez",
] as const;

function mesParcelaLabel(iso: string) {
  const [year, month] = iso.slice(0, 7).split("-").map(Number);
  if (!year || !month) return iso.slice(0, 7);
  return `${MESES_PARCELA[month - 1]}/${String(year).slice(2)}`;
}

const RECORRENCIA_HORIZONTE_MESES = 120;

function todayIsoBrasil(): string {
  return isoDateOnly(new Date());
}

function statusAbertoPorVencimento(
  status: string,
  vencimento: Date,
): FinanceiroTituloStatus {
  if (
    status !== FinanceiroTituloStatus.aberto &&
    status !== FinanceiroTituloStatus.atrasado
  ) {
    return status as FinanceiroTituloStatus;
  }
  return isoDateOnly(vencimento) < todayIsoBrasil()
    ? FinanceiroTituloStatus.atrasado
    : FinanceiroTituloStatus.aberto;
}

function startOfMonthIso(iso: string): string {
  return `${iso.slice(0, 7)}-01`;
}

function endOfMonthIso(iso: string): string {
  const [y, m] = iso.slice(0, 10).split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${y}-${String(m).padStart(2, "0")}-${String(last).padStart(2, "0")}`;
}

/** Segunda-feira da semana ISO (semana começa na segunda). */
function startOfWeekIso(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const day = dt.getUTCDay(); // 0=dom
  const diff = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diff);
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

function isoWeekKey(iso: string): {
  chave: string;
  inicio: string;
  fim: string;
} {
  const inicio = startOfWeekIso(iso);
  const fim = addDaysIso(inicio, 6);
  const [y, m, d] = inicio.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  // ISO week number
  const thursday = new Date(date);
  thursday.setUTCDate(date.getUTCDate() + 3 - ((date.getUTCDay() + 6) % 7));
  const week1 = new Date(Date.UTC(thursday.getUTCFullYear(), 0, 4));
  const week =
    1 +
    Math.round(
      ((thursday.getTime() - week1.getTime()) / 86400000 -
        3 +
        ((week1.getUTCDay() + 6) % 7)) /
        7,
    );
  const year = thursday.getUTCFullYear();
  return {
    chave: `${year}-W${String(week).padStart(2, "0")}`,
    inicio,
    fim,
  };
}

function quarterKey(iso: string): {
  chave: string;
  inicio: string;
  fim: string;
} {
  const [y, m] = iso.slice(0, 10).split("-").map(Number);
  const q = Math.floor((m - 1) / 3) + 1;
  const startMonth = (q - 1) * 3 + 1;
  const endMonth = startMonth + 2;
  const inicio = `${y}-${String(startMonth).padStart(2, "0")}-01`;
  const fim = endOfMonthIso(`${y}-${String(endMonth).padStart(2, "0")}-01`);
  return { chave: `${y}-Q${q}`, inicio, fim };
}

type FluxoEvento = {
  data: string;
  tipo: "entrada" | "saida";
  valor: number;
  natureza: "realizado" | "previsto";
  origem: "titulo" | "movimento" | "comissao";
  id: string;
  descricao: string;
  parceiro: string;
  categoria: string;
  centro: string;
  status: string;
  contrato?: boolean;
};

@Injectable()
export class FinanceiroService {
  constructor(private readonly prisma: PrismaService) {}

  // ─── Parceiros ───────────────────────────────────────────────

  listParceiros(requester: AuthenticatedUser) {
    this.assertAccess(requester);
    const tenantId = resolveFinanceiroTenantId(requester);
    const fornecedorOnly = requester.role === Role.super_admin;
    return Promise.all([
      this.prisma.financeiroParceiro.findMany({
        where: {
          tenantId,
          ...(fornecedorOnly
            ? {
                tipo: {
                  in: [
                    FinanceiroParceiroTipo.fornecedor,
                    FinanceiroParceiroTipo.ambos,
                  ],
                },
              }
            : {}),
        },
        orderBy: { nome: "asc" },
      }),
      this.prisma.financeiroMovimento.findMany({
        where: {
          tenantId,
          parceiroId: { not: null },
          status: {
            in: [
              FinanceiroTituloStatus.aberto,
              FinanceiroTituloStatus.atrasado,
            ],
          },
        },
        select: { parceiroId: true, tipo: true, valor: true },
      }),
    ]).then(([rows, movimentos]) => {
      const saldoByParceiro = this.sumSaldoPorParceiro(movimentos);
      return rows.map((r) =>
        this.mapParceiro({
          ...r,
          saldoAberto: saldoByParceiro.get(r.id) ?? 0,
        }),
      );
    });
  }

  async createParceiro(dto: CreateParceiroDto, requester: AuthenticatedUser) {
    this.assertWrite(requester);
    const tenantId = resolveFinanceiroTenantId(requester);
    const tipo =
      requester.role === Role.super_admin
        ? FinanceiroParceiroTipo.fornecedor
        : dto.tipo;
    const row = await this.prisma.financeiroParceiro.create({
      data: {
        tenantId,
        nome: dto.nome.trim(),
        documento: dto.documento.trim(),
        tipo,
        email: dto.email?.trim() || null,
        telefone: dto.telefone?.trim() || null,
        cidade: dto.cidade?.trim() || null,
        imobiliaria: dto.imobiliaria?.trim() || "",
        saldoAberto: 0,
        ativo: dto.ativo ?? true,
      },
    });
    return this.mapParceiro(row);
  }

  async updateParceiro(
    id: string,
    dto: UpdateParceiroDto,
    requester: AuthenticatedUser,
  ) {
    this.assertWrite(requester);
    const tenantId = resolveFinanceiroTenantId(requester);
    await this.findParceiroOrFail(id, requester);
    const tipoOverride =
      requester.role === Role.super_admin
        ? FinanceiroParceiroTipo.fornecedor
        : dto.tipo;
    const row = await this.prisma.financeiroParceiro.update({
      where: { id },
      data: {
        ...(dto.nome !== undefined ? { nome: dto.nome.trim() } : {}),
        ...(dto.documento !== undefined
          ? { documento: dto.documento.trim() }
          : {}),
        ...(tipoOverride !== undefined ? { tipo: tipoOverride } : {}),
        ...(dto.email !== undefined
          ? { email: dto.email?.trim() || null }
          : {}),
        ...(dto.telefone !== undefined
          ? { telefone: dto.telefone?.trim() || null }
          : {}),
        ...(dto.cidade !== undefined
          ? { cidade: dto.cidade?.trim() || null }
          : {}),
        ...(dto.imobiliaria !== undefined
          ? { imobiliaria: dto.imobiliaria?.trim() || "" }
          : {}),
        ...(dto.ativo !== undefined ? { ativo: dto.ativo } : {}),
      },
    });
    await this.recalcSaldoParceiro(tenantId, id);
    const saldo =
      (
        await this.prisma.financeiroParceiro.findFirst({
          where: { id, tenantId },
          select: { saldoAberto: true },
        })
      )?.saldoAberto ?? 0;
    return this.mapParceiro({ ...row, saldoAberto: saldo });
  }

  async removeParceiro(id: string, requester: AuthenticatedUser) {
    this.assertWrite(requester);
    await this.findParceiroOrFail(id, requester);
    await this.prisma.financeiroParceiro.delete({ where: { id } });
    return { ok: true };
  }

  // ─── Categorias ──────────────────────────────────────────────

  async listCategorias(
    requester: AuthenticatedUser,
    tipo?: FinanceiroMovimentoTipo,
  ) {
    this.assertAccess(requester);
    this.assertTenantCentrosModule(requester);
    const tenantId = resolveFinanceiroTenantId(requester);
    await this.ensureDefaultCategorias(tenantId);
    const rows = await this.prisma.financeiroCategoria.findMany({
      where: {
        tenantId,
        ...(tipo ? { tipo } : {}),
      },
      orderBy: [{ tipo: "asc" }, { nome: "asc" }],
    });
    return rows.map((r) => this.mapCategoria(r));
  }

  async createCategoria(dto: CreateCategoriaDto, requester: AuthenticatedUser) {
    this.assertWrite(requester);
    this.assertTenantCentrosModule(requester);
    const tenantId = resolveFinanceiroTenantId(requester);
    const nome = dto.nome.trim();
    try {
      const row = await this.prisma.financeiroCategoria.create({
        data: {
          tenantId,
          nome,
          tipo: dto.tipo,
          ativo: dto.ativo ?? true,
        },
      });
      return this.mapCategoria(row);
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002"
      ) {
        throw new BadRequestException(
          "Já existe uma categoria com este nome neste tipo.",
        );
      }
      throw err;
    }
  }

  async updateCategoria(
    id: string,
    dto: UpdateCategoriaDto,
    requester: AuthenticatedUser,
  ) {
    this.assertWrite(requester);
    this.assertTenantCentrosModule(requester);
    await this.findCategoriaOrFail(id, requester);
    try {
      const row = await this.prisma.financeiroCategoria.update({
        where: { id },
        data: {
          ...(dto.nome !== undefined ? { nome: dto.nome.trim() } : {}),
          ...(dto.tipo !== undefined ? { tipo: dto.tipo } : {}),
          ...(dto.ativo !== undefined ? { ativo: dto.ativo } : {}),
        },
      });
      return this.mapCategoria(row);
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002"
      ) {
        throw new BadRequestException(
          "Já existe uma categoria com este nome neste tipo.",
        );
      }
      throw err;
    }
  }

  async removeCategoria(id: string, requester: AuthenticatedUser) {
    this.assertWrite(requester);
    this.assertTenantCentrosModule(requester);
    await this.findCategoriaOrFail(id, requester);
    await this.prisma.financeiroCategoria.delete({ where: { id } });
    return { ok: true };
  }

  /**
   * Resumo analítico:
   * - entrada → Centro de recebimentos
   * - saída → Centro de despesas
   * - sem tipo → ambos (nomes unificados)
   */
  async resumoCategorias(
    requester: AuthenticatedUser,
    opts?: {
      periodo?: "mes" | "trimestre" | "ano" | "tudo";
      tipo?: FinanceiroMovimentoTipo;
    },
  ) {
    this.assertAccess(requester);
    this.assertTenantCentrosModule(requester);
    const tenantId = resolveFinanceiroTenantId(requester);
    await this.ensureDefaultDespesaCategorias(tenantId);
    await this.ensureDefaultRecebimentoCategorias(tenantId);
    await this.cleanupReceitaTiposFromDespesas(tenantId);
    await this.unifyCentroIntoCategoria(tenantId);

    const periodo = opts?.periodo ?? "mes";
    const { gte, lt } = this.periodoDateBounds(periodo);
    const dataFilter =
      gte || lt
        ? {
            ...(gte ? { gte } : {}),
            ...(lt ? { lt } : {}),
          }
        : undefined;

    const useRecebimentos =
      !opts?.tipo || opts.tipo === FinanceiroMovimentoTipo.entrada;
    const useDespesas =
      !opts?.tipo || opts.tipo === FinanceiroMovimentoTipo.saida;

    const [recebimentoTipos, despesaTipos, movimentos, titulosAbertos] =
      await Promise.all([
        useRecebimentos
          ? this.prisma.financeiroRecebimentoTipo.findMany({
              where: { tenantId },
              orderBy: [{ nome: "asc" }, { natureza: "asc" }],
            })
          : Promise.resolve([]),
        useDespesas
          ? this.prisma.financeiroDespesaTipo.findMany({
              where: { tenantId, ativo: true },
              orderBy: [{ nome: "asc" }, { natureza: "asc" }],
            })
          : Promise.resolve([]),
        this.prisma.financeiroMovimento.findMany({
          where: {
            tenantId,
            status: { not: FinanceiroTituloStatus.cancelado },
            ...(opts?.tipo ? { tipo: opts.tipo } : {}),
            ...(dataFilter ? { data: dataFilter } : {}),
          },
          select: { categoria: true, centro: true, tipo: true, valor: true },
        }),
        this.prisma.financeiroTitulo.findMany({
          where: {
            tenantId,
            status: {
              in: [
                FinanceiroTituloStatus.aberto,
                FinanceiroTituloStatus.atrasado,
              ],
            },
            ...(opts?.tipo
              ? {
                  tipo:
                    opts.tipo === FinanceiroMovimentoTipo.entrada
                      ? FinanceiroTituloTipo.receber
                      : FinanceiroTituloTipo.pagar,
                }
              : {}),
            ...(dataFilter ? { vencimento: dataFilter } : {}),
          },
          select: { categoria: true, centro: true, tipo: true, valor: true },
        }),
      ]);

    const tipos = [
      ...recebimentoTipos.map((t) => ({
        ...t,
        _origem: "recebimento" as const,
      })),
      ...despesaTipos.map((t) => ({ ...t, _origem: "despesa" as const })),
    ];

    type Acc = {
      nome: string;
      total: number;
      quantidade: number;
      emAberto: number;
      qtdAberto: number;
      totalEntradas: number;
      totalSaidas: number;
    };
    const realized = new Map<string, Acc>();
    const norm = (nome: string) => nome.trim().toLowerCase();
    const resolveNome = (categoria: string, centro: string) => {
      const cat = categoria?.trim() || "";
      const cen = centro?.trim() || "";
      return cat || cen || "Sem categoria";
    };
    const ensureAcc = (nome: string) => {
      const key = norm(nome);
      const cur = realized.get(key);
      if (cur) return cur;
      const created: Acc = {
        nome,
        total: 0,
        quantidade: 0,
        emAberto: 0,
        qtdAberto: 0,
        totalEntradas: 0,
        totalSaidas: 0,
      };
      realized.set(key, created);
      return created;
    };

    for (const m of movimentos) {
      const nome = resolveNome(m.categoria, m.centro);
      const cur = ensureAcc(nome);
      cur.total += m.valor;
      cur.quantidade += 1;
      if (m.tipo === FinanceiroMovimentoTipo.entrada)
        cur.totalEntradas += m.valor;
      else cur.totalSaidas += m.valor;
    }
    for (const t of titulosAbertos) {
      const nome = resolveNome(t.categoria, t.centro);
      const cur = ensureAcc(nome);
      cur.emAberto += t.valor;
      cur.qtdAberto += 1;
    }

    // Cadastro único: um registro por nome (prioriza tipo ativo).
    const byName = new Map<
      string,
      {
        id: string;
        nome: string;
        ativo: boolean;
        createdAt: string;
        natureza: FinanceiroDespesaNatureza;
      }
    >();
    for (const t of tipos) {
      const key = norm(t.nome);
      const prev = byName.get(key);
      if (!prev) {
        byName.set(key, {
          id: t.id,
          nome: t.nome,
          ativo: t.ativo,
          createdAt: t.createdAt.toISOString(),
          natureza: t.natureza,
        });
        continue;
      }
      if (!prev.ativo && t.ativo) {
        byName.set(key, {
          id: t.id,
          nome: t.nome,
          ativo: t.ativo,
          createdAt: t.createdAt.toISOString(),
          natureza: t.natureza,
        });
      }
    }

    const pickTotal = (acc: {
      total: number;
      totalEntradas: number;
      totalSaidas: number;
    }) =>
      opts?.tipo === FinanceiroMovimentoTipo.entrada
        ? acc.totalEntradas
        : opts?.tipo === FinanceiroMovimentoTipo.saida
          ? acc.totalSaidas
          : acc.total;

    const emptyTotals = {
      total: 0,
      totalEntradas: 0,
      totalSaidas: 0,
      quantidade: 0,
      emAberto: 0,
      qtdAberto: 0,
    };

    const rows = [...byName.values()].map((c) => {
      const acc = realized.get(norm(c.nome)) ?? emptyTotals;
      return {
        id: c.id,
        nome: c.nome,
        tipo: opts?.tipo ?? null,
        natureza: c.natureza,
        ativo: c.ativo,
        createdAt: c.createdAt,
        total: pickTotal(acc),
        totalEntradas: acc.totalEntradas,
        totalSaidas: acc.totalSaidas,
        quantidade: acc.quantidade,
        emAberto: acc.emAberto,
        qtdAberto: acc.qtdAberto,
        percentual: 0,
      };
    });

    // Nomes só em lançamentos (órfãos).
    for (const [key, acc] of realized) {
      if (byName.has(key)) continue;
      rows.push({
        id: "",
        nome: acc.nome,
        tipo: opts?.tipo ?? null,
        natureza: FinanceiroDespesaNatureza.variavel,
        ativo: true,
        createdAt: "",
        total: pickTotal(acc),
        totalEntradas: acc.totalEntradas,
        totalSaidas: acc.totalSaidas,
        quantidade: acc.quantidade,
        emAberto: acc.emAberto,
        qtdAberto: acc.qtdAberto,
        percentual: 0,
      });
    }

    const totalEntradas = rows.reduce((s, r) => s + r.totalEntradas, 0);
    const totalSaidas = rows.reduce((s, r) => s + r.totalSaidas, 0);
    const baseTotal =
      opts?.tipo === FinanceiroMovimentoTipo.entrada
        ? totalEntradas
        : opts?.tipo === FinanceiroMovimentoTipo.saida
          ? totalSaidas
          : totalEntradas + totalSaidas;

    for (const r of rows) {
      r.percentual =
        baseTotal > 0 ? Number(((r.total / baseTotal) * 100).toFixed(1)) : 0;
    }

    rows.sort(
      (a, b) => b.total - a.total || a.nome.localeCompare(b.nome, "pt-BR"),
    );

    return {
      periodo,
      totalEntradas,
      totalSaidas,
      categorias: rows,
    };
  }

  // ─── Movimentos ──────────────────────────────────────────────

  listMovimentos(requester: AuthenticatedUser) {
    this.assertAccess(requester);
    const tenantId = resolveFinanceiroTenantId(requester);
    return this.prisma.financeiroMovimento
      .findMany({
        where: { tenantId },
        orderBy: { data: "desc" },
      })
      .then((rows) => rows.map((r) => this.mapMovimento(r)));
  }

  async createMovimento(dto: CreateMovimentoDto, requester: AuthenticatedUser) {
    this.assertWrite(requester);
    const tenantId = resolveFinanceiroTenantId(requester);
    const parceiroNome = await this.resolveParceiroNome(
      tenantId,
      dto.parceiroId,
      dto.parceiroNome,
    );
    const label = dto.categoria.trim() || dto.centro?.trim() || "";
    const categoria =
      dto.tipo === FinanceiroMovimentoTipo.entrada ? label : label;
    const centro = dto.tipo === FinanceiroMovimentoTipo.saida ? label : "";
    const natureza = this.resolveDespesaNatureza(
      dto.tipo === FinanceiroMovimentoTipo.saida,
      dto.natureza,
    );
    const row = await this.prisma.financeiroMovimento.create({
      data: {
        tenantId,
        data: parseDayStart(dto.data),
        descricao: dto.descricao.trim(),
        parceiroId: dto.parceiroId || null,
        parceiroNome,
        categoria,
        centro,
        natureza,
        tipo: dto.tipo,
        valor: dto.valor,
        status: dto.status ?? FinanceiroTituloStatus.aberto,
        formaPagamento: dto.formaPagamento?.trim() || "",
      },
    });
    await this.recalcSaldoParceiro(tenantId, row.parceiroId);
    return this.mapMovimento(row);
  }

  async updateMovimento(
    id: string,
    dto: UpdateMovimentoDto,
    requester: AuthenticatedUser,
  ) {
    this.assertWrite(requester);
    const existing = await this.findMovimentoOrFail(id, requester);
    const tenantId = resolveFinanceiroTenantId(requester);

    let parceiroId = existing.parceiroId;
    let parceiroNome = existing.parceiroNome;

    if (dto.parceiroId !== undefined || dto.parceiroNome !== undefined) {
      const nextId =
        dto.parceiroId === undefined ? existing.parceiroId : dto.parceiroId;
      parceiroId = nextId || null;
      parceiroNome = await this.resolveParceiroNome(
        tenantId,
        nextId || undefined,
        dto.parceiroNome ?? undefined,
      );
    }

    const row = await this.prisma.financeiroMovimento.update({
      where: { id },
      data: {
        ...(dto.data !== undefined ? { data: parseDayStart(dto.data) } : {}),
        ...(dto.descricao !== undefined
          ? { descricao: dto.descricao.trim() }
          : {}),
        ...(dto.parceiroId !== undefined || dto.parceiroNome !== undefined
          ? { parceiroId, parceiroNome }
          : {}),
        ...(dto.categoria !== undefined || dto.centro !== undefined
          ? (() => {
              const tipoMov = dto.tipo ?? existing.tipo;
              const label =
                (dto.categoria !== undefined
                  ? dto.categoria.trim()
                  : undefined) ??
                (dto.centro !== undefined ? dto.centro?.trim() || "" : "") ??
                "";
              return tipoMov === FinanceiroMovimentoTipo.saida
                ? { categoria: label, centro: label }
                : { categoria: label, centro: "" };
            })()
          : {}),
        ...(dto.tipo !== undefined ? { tipo: dto.tipo } : {}),
        ...(dto.valor !== undefined ? { valor: dto.valor } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.formaPagamento !== undefined
          ? { formaPagamento: dto.formaPagamento?.trim() || "" }
          : {}),
        ...(dto.natureza !== undefined
          ? {
              natureza: this.resolveDespesaNatureza(
                (dto.tipo ?? existing.tipo) === FinanceiroMovimentoTipo.saida,
                dto.natureza,
              ),
            }
          : {}),
      },
    });

    const parceiroIds = new Set<string>();
    if (existing.parceiroId) parceiroIds.add(existing.parceiroId);
    if (row.parceiroId) parceiroIds.add(row.parceiroId);
    for (const pid of parceiroIds) {
      await this.recalcSaldoParceiro(tenantId, pid);
    }

    return this.mapMovimento(row);
  }

  async removeMovimento(id: string, requester: AuthenticatedUser) {
    this.assertWrite(requester);
    const existing = await this.findMovimentoOrFail(id, requester);
    const tenantId = resolveFinanceiroTenantId(requester);
    await this.prisma.financeiroMovimento.delete({ where: { id } });
    await this.recalcSaldoParceiro(tenantId, existing.parceiroId);
    return { ok: true };
  }

  // ─── Títulos ─────────────────────────────────────────────────

  async listTitulos(
    requester: AuthenticatedUser,
    tipo?: FinanceiroTituloTipo,
    grupoParcelasId?: string,
    origem?: "normal" | "contrato" | "comissao" | "sem_comissao",
  ) {
    this.assertAccess(requester);
    const tenantId = resolveFinanceiroTenantId(requester);
    try {
      await this.extendIndeterminateRecurrences(tenantId);
    } catch {
      // Não bloqueia a listagem se a renovação falhar.
    }
    await this.syncTitulosAtrasados(tenantId).catch(() => undefined);
    await this.agruparTitulosParceladosDeComissao(tenantId).catch(
      () => undefined,
    );
    return this.prisma.financeiroTitulo
      .findMany({
        where: {
          tenantId,
          ...(tipo ? { tipo } : {}),
          ...(grupoParcelasId ? { grupoParcelasId } : {}),
          ...(origem === "contrato"
            ? {
                OR: [
                  { platformContratoId: { not: null } },
                  { platformFornecedorContratoId: { not: null } },
                ],
              }
            : origem === "comissao"
              ? { comissaoId: { not: null } }
              : origem === "sem_comissao"
                ? { comissaoId: null }
                : origem === "normal"
                  ? {
                      platformContratoId: null,
                      platformFornecedorContratoId: null,
                      comissaoId: null,
                    }
                  : {}),
        },
        include: { movimento: { select: { formaPagamento: true } } },
        orderBy: { vencimento: "asc" },
      })
      .then((rows) => rows.map((r) => this.mapTitulo(r)));
  }

  async createTitulo(dto: CreateTituloDto, requester: AuthenticatedUser) {
    this.assertWrite(requester);
    const tenantId = resolveFinanceiroTenantId(requester);
    const parceiroNome = await this.resolveParceiroNome(
      tenantId,
      dto.parceiroId,
      dto.parceiroNome,
    );
    const vencimento = parseDayStart(dto.vencimento);
    const jaPago =
      (dto.status ?? FinanceiroTituloStatus.aberto) ===
      FinanceiroTituloStatus.pago;
    const status = jaPago
      ? FinanceiroTituloStatus.pago
      : statusAbertoPorVencimento(
          dto.status ?? FinanceiroTituloStatus.aberto,
          vencimento,
        );
    const descricao = dto.descricao.trim();
    const { categoria, centro } = this.resolveTituloCategoriaCentro(
      dto.tipo,
      dto.categoria,
      dto.centro,
    );
    const natureza = this.resolveDespesaNatureza(
      dto.tipo === FinanceiroTituloTipo.pagar,
      dto.natureza,
    );
    const parceiroId = dto.parceiroId || null;

    const row = await this.prisma.$transaction(async (tx) => {
      const titulo = await tx.financeiroTitulo.create({
        data: {
          tenantId,
          tipo: dto.tipo,
          descricao,
          parceiroId,
          parceiroNome,
          categoria,
          centro,
          natureza,
          vencimento,
          valor: dto.valor,
          status,
          parcela: dto.parcela?.trim() || "",
          ...(dto.platformContratoId
            ? { platformContratoId: dto.platformContratoId }
            : {}),
          ...(jaPago ? { dataPagamento: vencimento } : {}),
        },
      });

      if (jaPago) {
        const tipoMov =
          dto.tipo === FinanceiroTituloTipo.receber
            ? FinanceiroMovimentoTipo.entrada
            : FinanceiroMovimentoTipo.saida;
        await tx.financeiroMovimento.create({
          data: {
            tenantId,
            data: vencimento,
            descricao,
            parceiroId,
            parceiroNome,
            categoria: categoria || "Título",
            centro,
            natureza,
            tipo: tipoMov,
            valor: dto.valor,
            status: FinanceiroTituloStatus.pago,
            formaPagamento: "",
            tituloId: titulo.id,
          },
        });
      }

      return titulo;
    });

    if (jaPago) {
      await this.recalcSaldoParceiro(tenantId, parceiroId);
    }

    return this.mapTitulo(row);
  }

  async createTitulosParcelado(
    dto: CreateTitulosParceladoDto,
    requester: AuthenticatedUser,
  ) {
    this.assertWrite(requester);
    const tenantId = resolveFinanceiroTenantId(requester);
    if (!dto.parcelas?.length || dto.parcelas.length < 2) {
      throw new BadRequestException("Informe ao menos 2 parcelas.");
    }
    for (const p of dto.parcelas) {
      if (!Number.isFinite(p.valor) || p.valor <= 0) {
        throw new BadRequestException(
          "Todas as parcelas precisam de valor maior que zero.",
        );
      }
    }
    const parceiroNome = await this.resolveParceiroNome(
      tenantId,
      dto.parceiroId,
      dto.parceiroNome,
    );
    const grupoParcelasId = randomUUID();
    const n = dto.parcelas.length;
    const descricao = dto.descricao.trim();
    const { categoria, centro } = this.resolveTituloCategoriaCentro(
      dto.tipo,
      dto.categoria,
      dto.centro,
    );
    const natureza = this.resolveDespesaNatureza(
      dto.tipo === FinanceiroTituloTipo.pagar,
      dto.natureza,
    );

    const rows = await this.prisma.$transaction(
      dto.parcelas.map((p, i) =>
        this.prisma.financeiroTitulo.create({
          data: {
            tenantId,
            tipo: dto.tipo,
            descricao,
            parceiroId: dto.parceiroId || null,
            parceiroNome,
            categoria,
            centro,
            natureza,
            vencimento: parseDayStart(p.vencimento),
            valor: p.valor,
            status: statusAbertoPorVencimento(
              FinanceiroTituloStatus.aberto,
              parseDayStart(p.vencimento),
            ),
            parcela: dto.indeterminado
              ? mesParcelaLabel(isoDateOnly(parseDayStart(p.vencimento)))
              : `${i + 1}/${n}`,
            grupoParcelasId,
            recorrenciaIndeterminada: Boolean(dto.indeterminado),
            ...(dto.platformContratoId
              ? { platformContratoId: dto.platformContratoId }
              : {}),
          },
        }),
      ),
    );

    return rows.map((r) => this.mapTitulo(r));
  }

  /** Aberto com vencimento anterior a hoje vira atrasado (e o inverso, se a data for prorrogada). */
  private async syncTitulosAtrasados(tenantId: string) {
    const hoje = parseDayStart(todayIsoBrasil());
    await this.prisma.financeiroTitulo.updateMany({
      where: {
        tenantId,
        status: FinanceiroTituloStatus.aberto,
        vencimento: { lt: hoje },
      },
      data: { status: FinanceiroTituloStatus.atrasado },
    });
    await this.prisma.financeiroTitulo.updateMany({
      where: {
        tenantId,
        status: FinanceiroTituloStatus.atrasado,
        vencimento: { gte: hoje },
      },
      data: { status: FinanceiroTituloStatus.aberto },
    });
    await this.prisma.financeiroMovimento.updateMany({
      where: {
        tenantId,
        status: FinanceiroTituloStatus.aberto,
        titulo: { status: FinanceiroTituloStatus.atrasado },
      },
      data: { status: FinanceiroTituloStatus.atrasado },
    });
    await this.prisma.financeiroMovimento.updateMany({
      where: {
        tenantId,
        status: FinanceiroTituloStatus.atrasado,
        titulo: { status: FinanceiroTituloStatus.aberto },
      },
      data: { status: FinanceiroTituloStatus.aberto },
    });
  }

  /** Mantém anos à frente nas contas mensais sem data de término. */
  private async extendIndeterminateRecurrences(tenantId: string) {
    const grupos = await this.prisma.financeiroTitulo.findMany({
      where: {
        tenantId,
        recorrenciaIndeterminada: true,
        grupoParcelasId: { not: null },
      },
      distinct: ["grupoParcelasId"],
      select: { grupoParcelasId: true },
    });
    if (grupos.length === 0) return;

    const horizonte = addMonthsIso(
      todayIsoBrasil(),
      RECORRENCIA_HORIZONTE_MESES,
    );

    for (const { grupoParcelasId } of grupos) {
      if (!grupoParcelasId) continue;
      const titulos = await this.prisma.financeiroTitulo.findMany({
        where: { tenantId, grupoParcelasId },
        orderBy: { vencimento: "desc" },
      });
      const ultimo = titulos[0];
      if (!ultimo) continue;
      const existentes = new Set(
        titulos.map((titulo) => isoDateOnly(titulo.vencimento)),
      );
      let cursor = isoDateOnly(ultimo.vencimento);
      const novos: Prisma.FinanceiroTituloCreateManyInput[] = [];
      while (cursor < horizonte) {
        cursor = addMonthsIso(cursor, 1);
        if (existentes.has(cursor) || cursor > horizonte) continue;
        novos.push({
          tenantId,
          tipo: ultimo.tipo,
          descricao: ultimo.descricao,
          parceiroId: ultimo.parceiroId,
          parceiroNome: ultimo.parceiroNome,
          categoria: ultimo.categoria,
          centro: ultimo.centro,
          natureza: ultimo.natureza,
          vencimento: parseDayStart(cursor),
          valor: ultimo.valor,
          status: FinanceiroTituloStatus.aberto,
          parcela: mesParcelaLabel(cursor),
          grupoParcelasId,
          recorrenciaIndeterminada: true,
          platformContratoId: ultimo.platformContratoId,
          platformFornecedorContratoId: ultimo.platformFornecedorContratoId,
        });
      }
      if (novos.length > 0) {
        await this.prisma.financeiroTitulo.createMany({ data: novos });
      }
    }
  }

  async updateTitulo(
    id: string,
    dto: UpdateTituloDto,
    requester: AuthenticatedUser,
  ) {
    this.assertWrite(requester);
    const existing = await this.findTituloOrFail(id, requester);
    const tenantId = resolveFinanceiroTenantId(requester);

    if (
      dto.status === FinanceiroTituloStatus.pago &&
      existing.status !== FinanceiroTituloStatus.pago
    ) {
      throw new BadRequestException(
        "Use a baixa para marcar o título como pago.",
      );
    }

    let parceiroId = existing.parceiroId;
    let parceiroNome = existing.parceiroNome;
    if (dto.parceiroId !== undefined || dto.parceiroNome !== undefined) {
      const nextId =
        dto.parceiroId === undefined ? existing.parceiroId : dto.parceiroId;
      parceiroId = nextId || null;
      parceiroNome = await this.resolveParceiroNome(
        tenantId,
        nextId || undefined,
        dto.parceiroNome ?? undefined,
      );
    }

    const nextStatusRequested = dto.status ?? existing.status;
    const vencimentoNext =
      dto.vencimento !== undefined
        ? parseDayStart(dto.vencimento)
        : existing.vencimento;
    const nextStatus = statusAbertoPorVencimento(
      nextStatusRequested,
      vencimentoNext,
    );
    const estornar =
      existing.status === FinanceiroTituloStatus.pago &&
      nextStatus !== FinanceiroTituloStatus.pago;

    const row = await this.prisma.$transaction(async (tx) => {
      if (estornar) {
        await tx.financeiroMovimento.deleteMany({ where: { tituloId: id } });
      }

      const updated = await tx.financeiroTitulo.update({
        where: { id },
        data: {
          ...(dto.tipo !== undefined ? { tipo: dto.tipo } : {}),
          ...(dto.descricao !== undefined
            ? { descricao: dto.descricao.trim() }
            : {}),
          ...(dto.parceiroId !== undefined || dto.parceiroNome !== undefined
            ? { parceiroId, parceiroNome }
            : {}),
          ...(dto.categoria !== undefined || dto.centro !== undefined
            ? this.resolveTituloCategoriaCentro(
                dto.tipo ?? existing.tipo,
                dto.categoria !== undefined
                  ? dto.categoria
                  : existing.categoria,
                dto.centro !== undefined ? dto.centro : existing.centro,
              )
            : {}),
          ...(dto.vencimento !== undefined
            ? { vencimento: parseDayStart(dto.vencimento) }
            : {}),
          ...(dto.valor !== undefined ? { valor: dto.valor } : {}),
          status: nextStatus,
          ...(dto.parcela !== undefined
            ? { parcela: dto.parcela?.trim() || "" }
            : {}),
          ...(dto.natureza !== undefined
            ? {
                natureza: this.resolveDespesaNatureza(
                  (dto.tipo ?? existing.tipo) === FinanceiroTituloTipo.pagar,
                  dto.natureza,
                ),
              }
            : {}),
          ...(estornar ? { dataPagamento: null } : {}),
        },
      });

      if (!estornar && nextStatus === FinanceiroTituloStatus.pago) {
        const tipoMov =
          updated.tipo === FinanceiroTituloTipo.receber
            ? FinanceiroMovimentoTipo.entrada
            : FinanceiroMovimentoTipo.saida;
        await tx.financeiroMovimento.updateMany({
          where: { tituloId: id },
          data: {
            descricao: updated.descricao,
            parceiroId: updated.parceiroId,
            parceiroNome: updated.parceiroNome,
            categoria: updated.categoria || "Título",
            centro:
              updated.tipo === FinanceiroTituloTipo.pagar
                ? updated.centro || updated.categoria || "Título"
                : "",
            natureza: updated.natureza,
            tipo: tipoMov,
            valor: updated.valor,
          },
        });
      }

      return updated;
    });

    const parceiroIds = new Set<string>();
    if (existing.parceiroId) parceiroIds.add(existing.parceiroId);
    if (row.parceiroId) parceiroIds.add(row.parceiroId);
    for (const pid of parceiroIds) {
      await this.recalcSaldoParceiro(tenantId, pid);
    }

    if (estornar && existing.comissaoId) {
      await this.sincronizarStatusComissaoPelosTitulos(
        existing.comissaoId,
        tenantId,
      );
    }

    return this.mapTitulo(row);
  }

  async updateTitulosGrupo(
    grupoParcelasId: string,
    dto: UpdateTitulosGrupoDto,
    requester: AuthenticatedUser,
  ) {
    this.assertWrite(requester);
    const tenantId = resolveFinanceiroTenantId(requester);
    const rows = await this.prisma.financeiroTitulo.findMany({
      where: { tenantId, grupoParcelasId },
      orderBy: { vencimento: "asc" },
    });
    if (rows.length === 0) {
      throw new NotFoundException("Grupo de parcelas não encontrado.");
    }

    let sharedParceiroId: string | null | undefined;
    let sharedParceiroNome: string | undefined;
    if (dto.parceiroId !== undefined || dto.parceiroNome !== undefined) {
      const nextId =
        dto.parceiroId === undefined ? rows[0].parceiroId : dto.parceiroId;
      sharedParceiroId = nextId || null;
      sharedParceiroNome = await this.resolveParceiroNome(
        tenantId,
        nextId || undefined,
        dto.parceiroNome ?? undefined,
      );
    }

    const parcelaUpdates = new Map(
      (dto.parcelas ?? []).map((p) => [p.id, p] as const),
    );
    for (const item of parcelaUpdates.values()) {
      const found = rows.find((r) => r.id === item.id);
      if (!found) {
        throw new BadRequestException(
          "Uma ou mais parcelas não pertencem a este grupo.",
        );
      }
      if (
        item.status === FinanceiroTituloStatus.pago &&
        found.status !== FinanceiroTituloStatus.pago
      ) {
        throw new BadRequestException(
          "Use a baixa para marcar parcela como paga.",
        );
      }
    }

    const sharedData: Prisma.FinanceiroTituloUpdateManyMutationInput = {
      ...(dto.descricao !== undefined
        ? { descricao: dto.descricao.trim() }
        : {}),
      ...(sharedParceiroId !== undefined
        ? {
            parceiroId: sharedParceiroId,
            parceiroNome: sharedParceiroNome ?? "",
          }
        : {}),
      ...(dto.categoria !== undefined || dto.centro !== undefined
        ? this.resolveTituloCategoriaCentro(
            rows[0]?.tipo ?? FinanceiroTituloTipo.receber,
            dto.categoria,
            dto.centro,
          )
        : {}),
      ...(dto.natureza !== undefined
        ? {
            natureza: this.resolveDespesaNatureza(
              (rows[0]?.tipo ?? FinanceiroTituloTipo.receber) ===
                FinanceiroTituloTipo.pagar,
              dto.natureza,
            ),
          }
        : {}),
    };

    const hasShared = Object.keys(sharedData).length > 0;
    const parceiroIds = new Set(
      rows.map((r) => r.parceiroId).filter((id): id is string => Boolean(id)),
    );
    if (sharedParceiroId) parceiroIds.add(sharedParceiroId);

    await this.prisma.$transaction(async (tx) => {
      if (hasShared) {
        await tx.financeiroTitulo.updateMany({
          where: { tenantId, grupoParcelasId },
          data: sharedData,
        });
      }

      for (const row of rows) {
        const item = parcelaUpdates.get(row.id);
        if (!item && !hasShared) continue;

        const vencimentoNext =
          item?.vencimento !== undefined
            ? parseDayStart(item.vencimento)
            : row.vencimento;
        const nextStatus = statusAbertoPorVencimento(
          item?.status ?? row.status,
          vencimentoNext,
        );
        const estornar =
          row.status === FinanceiroTituloStatus.pago &&
          nextStatus !== FinanceiroTituloStatus.pago;

        if (estornar) {
          await tx.financeiroMovimento.deleteMany({
            where: { tituloId: row.id },
          });
        }

        const updated = await tx.financeiroTitulo.update({
          where: { id: row.id },
          data: {
            ...(item?.vencimento !== undefined
              ? { vencimento: parseDayStart(item.vencimento) }
              : {}),
            ...(item?.valor !== undefined ? { valor: item.valor } : {}),
            status: nextStatus,
            ...(estornar ? { dataPagamento: null } : {}),
          },
        });

        if (!estornar && updated.status === FinanceiroTituloStatus.pago) {
          const tipoMov =
            updated.tipo === FinanceiroTituloTipo.receber
              ? FinanceiroMovimentoTipo.entrada
              : FinanceiroMovimentoTipo.saida;
          await tx.financeiroMovimento.updateMany({
            where: { tituloId: row.id },
            data: {
              descricao: updated.descricao,
              parceiroId: updated.parceiroId,
              parceiroNome: updated.parceiroNome,
              categoria: updated.categoria || "Título",
              centro: updated.categoria || "Título",
              natureza: updated.natureza,
              tipo: tipoMov,
              valor: updated.valor,
            },
          });
        }
      }
    });

    const updated = await this.prisma.financeiroTitulo.findMany({
      where: { tenantId, grupoParcelasId },
      include: { movimento: { select: { formaPagamento: true } } },
      orderBy: { vencimento: "asc" },
    });

    for (const pid of parceiroIds) {
      await this.recalcSaldoParceiro(tenantId, pid);
    }

    return {
      updated: rows.length,
      skippedPago: 0,
      titulos: updated.map((r) => this.mapTitulo(r)),
    };
  }

  async removeTitulo(id: string, requester: AuthenticatedUser) {
    this.assertWrite(requester);
    const existing = await this.findTituloOrFail(id, requester);
    const tenantId = resolveFinanceiroTenantId(requester);
    const parceiroId = existing.parceiroId;

    // Remove movimento de baixa junto, para zerar KPIs / fluxo de caixa.
    await this.prisma.$transaction(async (tx) => {
      await tx.financeiroMovimento.deleteMany({ where: { tituloId: id } });
      await tx.financeiroTitulo.delete({ where: { id } });
    });

    await this.recalcSaldoParceiro(tenantId, parceiroId);
    return { ok: true };
  }

  async removeTitulosGrupo(
    grupoParcelasId: string,
    requester: AuthenticatedUser,
  ) {
    this.assertWrite(requester);
    const tenantId = resolveFinanceiroTenantId(requester);
    const rows = await this.prisma.financeiroTitulo.findMany({
      where: { tenantId, grupoParcelasId },
      select: { id: true, parceiroId: true },
    });
    if (rows.length === 0) {
      throw new NotFoundException("Grupo de parcelas não encontrado.");
    }

    const ids = rows.map((r) => r.id);
    const parceiroIds = new Set(
      rows.map((r) => r.parceiroId).filter((id): id is string => Boolean(id)),
    );

    await this.prisma.$transaction(async (tx) => {
      await tx.financeiroMovimento.deleteMany({
        where: { tituloId: { in: ids } },
      });
      await tx.financeiroTitulo.deleteMany({
        where: { tenantId, grupoParcelasId },
      });
    });

    for (const pid of parceiroIds) {
      await this.recalcSaldoParceiro(tenantId, pid);
    }

    return { ok: true, deleted: rows.length };
  }

  async baixarTitulo(
    id: string,
    dto: BaixarTituloDto,
    requester: AuthenticatedUser,
  ) {
    this.assertWrite(requester);
    const existing = await this.findTituloOrFail(id, requester);
    if (existing.status === FinanceiroTituloStatus.pago) {
      throw new BadRequestException("Título já está baixado.");
    }
    if (existing.status === FinanceiroTituloStatus.cancelado) {
      throw new BadRequestException("Título cancelado não pode ser baixado.");
    }
    const tenantId = resolveFinanceiroTenantId(requester);
    const dataPagamento = parseDayStart(dto.dataPagamento);
    const encargos = calcularEncargosAtraso(
      existing.valor,
      isoDateOnly(existing.vencimento),
      dto.dataPagamento.slice(0, 10),
    );
    const valorBaixa = encargos.valorAtualizado;
    const tipoMov =
      existing.tipo === FinanceiroTituloTipo.receber
        ? FinanceiroMovimentoTipo.entrada
        : FinanceiroMovimentoTipo.saida;

    const [titulo] = await this.prisma.$transaction([
      this.prisma.financeiroTitulo.update({
        where: { id },
        data: {
          status: FinanceiroTituloStatus.pago,
          dataPagamento,
        },
      }),
      this.prisma.financeiroMovimento.create({
        data: {
          tenantId,
          data: dataPagamento,
          descricao: existing.descricao,
          parceiroId: existing.parceiroId,
          parceiroNome: existing.parceiroNome,
          categoria: existing.categoria || "Título",
          centro: existing.centro,
          natureza: existing.natureza,
          tipo: tipoMov,
          valor: valorBaixa,
          status: FinanceiroTituloStatus.pago,
          formaPagamento: dto.formaPagamento?.trim() || "",
          tituloId: existing.id,
        },
      }),
    ]);

    await this.recalcSaldoParceiro(tenantId, existing.parceiroId);
    if (existing.comissaoId) {
      await this.sincronizarStatusComissaoPelosTitulos(
        existing.comissaoId,
        tenantId,
      );
    }
    return this.mapTitulo(titulo);
  }

  // ─── Comissões ───────────────────────────────────────────────

  async listVendasElegiveis(requester: AuthenticatedUser) {
    await this.assertComissaoAccess(requester);
    const tenantId = resolveFinanceiroTenantId(requester);
    const corretorSelect = {
      id: true,
      name: true,
      equipeId: true,
      equipe: {
        select: {
          name: true,
          gerenteId: true,
          gerente: { select: { name: true } },
        },
      },
    } as const;
    const rows = await this.prisma.documentacao.findMany({
      where: {
        tenantId,
        vgv: { gt: 0 },
        AND: [status2VendidoWhere()],
      },
      include: {
        corretor: { select: corretorSelect },
        lead: { select: { corretor: { select: corretorSelect } } },
        gerente: { select: { id: true, name: true } },
        empreendimento: { select: { nome: true } },
        construtora: { select: { nome: true } },
        proposta: { select: { unidade: true } },
        participantes: {
          select: {
            userId: true,
            papel: true,
            percentualVgv: true,
            principal: true,
            user: {
              select: {
                id: true,
                name: true,
                equipeId: true,
                equipe: {
                  select: {
                    id: true,
                    name: true,
                    gerenteId: true,
                    gerente: { select: { id: true, name: true } },
                  },
                },
              },
            },
          },
        },
      },
      orderBy: [{ dataVenda: "desc" }, { createdAt: "desc" }],
    });
    return (
      rows
        .filter((row) => isStatusVendido(row.status2))
        .map((row) => {
          const corretor = row.corretor ?? row.lead?.corretor;
          return {
            documentacaoId: row.id,
            cliente: row.nome,
            empreendimento: row.empreendimento?.nome ?? "",
            construtora: row.construtora?.nome ?? "",
            torreBloco: row.proposta?.unidade ?? "",
            dataVenda: isoDateOnly(row.dataVenda ?? row.createdAt),
            vgv: row.vgv!,
            corretorId: corretor?.id ?? null,
            corretor: corretor?.name ?? "",
            equipeId: corretor?.equipeId ?? null,
            equipe: corretor?.equipe?.name ?? "",
            gerenteId: row.gerente?.id ?? corretor?.equipe?.gerenteId ?? null,
            gerente: row.gerente?.name ?? corretor?.equipe?.gerente.name ?? "",
            origem: row.origem === "usado" ? "usado" : "lancamento",
            participantes: row.participantes.map((item) => ({
              userId: item.userId,
              papel: item.papel,
              percentualVgv: Number(item.percentualVgv),
              principal: item.principal,
              nome: item.user.name,
              equipeId: item.user.equipeId,
              equipe: item.user.equipe?.name ?? "",
              gerenteId: item.user.equipe?.gerenteId ?? null,
              gerente: item.user.equipe?.gerente.name ?? "",
            })),
          };
        })
        // createComissao exige corretor — não oferece venda sem dono.
        .filter((row) => Boolean(row.corretorId))
    );
  }

  async listComissoes(requester: AuthenticatedUser) {
    await this.assertComissaoAccess(requester);
    const tenantId = resolveFinanceiroTenantId(requester);
    const where: Prisma.FinanceiroComissaoWhereInput = { tenantId };
    if (isCorretorLike(requester.role) && !this.veVendasGerais(requester)) {
      where.OR = [
        { corretorId: requester.id },
        { fatias: { some: { userId: requester.id } } },
      ];
    }
    if (requester.role === Role.gerente) {
      // Inclui comissão sem equipe (equipeId null) se o gerente estiver no snapshot.
      where.OR = [
        { equipeRegistro: { gerenteId: requester.id } },
        { gerenteId: requester.id },
        { fatias: { some: { userId: requester.id } } },
      ];
    }
    if (
      requester.role === Role.admin ||
      requester.role === Role.super_admin ||
      this.veVendasGerais(requester)
    ) {
      await this.syncComissoesParaTitulos(tenantId);
    }
    await this.repararRotulosDasParcelas(tenantId);
    await this.repararComissoesDesatualizadas(tenantId);
    const rows = await this.prisma.financeiroComissao.findMany({
      where,
      orderBy: { dataVenda: "desc" },
      include: {
        notaFiscal: true,
        documentacao: {
          select: {
            construtora: { select: { nome: true } },
            participantes: {
              select: {
                userId: true,
                papel: true,
                percentualVgv: true,
                user: { select: { name: true } },
              },
            },
          },
        },
        parcelas: { orderBy: { numero: "asc" } },
        fatias: {
          include: { user: { select: { id: true, name: true } } },
        },
        titulos: {
          select: {
            id: true,
            tipo: true,
            parcela: true,
            status: true,
            valor: true,
            vencimento: true,
            dataPagamento: true,
            comissaoPapel: true,
          },
        },
      },
    });
    return rows.map((row) => ({
      ...this.mapComissao(row, requester),
      notaFiscal: row.notaFiscal
        ? {
            id: row.notaFiscal.id,
            numero: row.notaFiscal.numero,
            cliente: row.notaFiscal.cliente,
            vgv: row.notaFiscal.vgv == null ? null : Number(row.notaFiscal.vgv),
            corretor: row.notaFiscal.corretor,
            construtora: row.notaFiscal.construtora,
            empreendimento: row.notaFiscal.empreendimento,
            torreBloco: row.notaFiscal.torreBloco,
            dataEmissao: row.notaFiscal.dataEmissao
              ? isoDateOnly(row.notaFiscal.dataEmissao)
              : null,
            arquivoUrl: row.notaFiscal.arquivoUrl,
            arquivoNome: row.notaFiscal.arquivoNome,
          }
        : null,
    }));
  }

  async createComissao(dto: CreateComissaoDto, requester: AuthenticatedUser) {
    this.assertComissaoWrite(requester);
    const tenantId = resolveFinanceiroTenantId(requester);
    const corretorSelect = {
      id: true,
      name: true,
      equipeId: true,
      equipe: {
        select: {
          name: true,
          gerenteId: true,
          gerente: { select: { name: true } },
        },
      },
    } as const;
    const doc = await this.prisma.documentacao.findFirst({
      where: { id: dto.documentacaoId, tenantId },
      include: {
        corretor: { select: corretorSelect },
        lead: { select: { corretor: { select: corretorSelect } } },
        gerente: { select: { id: true, name: true } },
        empreendimento: { select: { nome: true } },
        participantes: true,
      },
    });
    if (!doc || !isStatusVendido(doc.status2) || !doc.vgv || doc.vgv <= 0) {
      throw new BadRequestException("Documentação não é uma venda elegível.");
    }
    const corretor = doc.corretor ?? doc.lead?.corretor;
    if (!corretor) {
      throw new BadRequestException("A documentação precisa ter um corretor.");
    }
    const gerenteId = doc.gerente?.id ?? corretor.equipe?.gerenteId ?? null;
    const gerenteNome =
      doc.gerente?.name ?? corretor.equipe?.gerente.name ?? "";
    const isDraft = dto.status === FinanceiroComissaoStatus.rascunho;
    const lancamento = this.comPercentuaisDasFatias(dto);
    const values = this.calculateComissaoDoLancamento(doc.vgv, lancamento, {
      allowIncomplete: isDraft,
    });
    const premiacao = this.calculatePremiacao(dto, {
      allowIncomplete: isDraft,
    });
    const row = await this.prisma.financeiroComissao.create({
      data: {
        tenantId,
        documentacaoId: doc.id,
        corretorId: corretor.id,
        gerenteId,
        equipeId: corretor.equipeId,
        corretor: corretor.name,
        gerente: gerenteNome,
        equipe: corretor.equipe?.name ?? "",
        empreendimento: doc.empreendimento?.nome ?? "",
        cliente: doc.nome,
        dataVenda: doc.dataVenda ?? doc.createdAt,
        dataPrevistaRecebimento: dto.semPrevisao
          ? null
          : parseDayStart(dto.dataPrevistaRecebimento || todayIsoBrasil()),
        status: dto.status ?? FinanceiroComissaoStatus.pendente,
        observacao: (dto.observacao ?? "").trim(),
        ...(dto.notaFiscalId ? { notaFiscalId: dto.notaFiscalId } : {}),
        ...values,
        ...premiacao,
      },
    });
    const saved = await this.persistParcelasRecebimento(row, dto, {
      allowIncomplete: isDraft,
    });
    await this.persistFatiasDaComissao(saved, dto.fatias);
    if (dto.participantes?.length && doc.id) {
      await this.atualizarParticipacaoDaVenda(doc.id, tenantId, dto.participantes);
    }
    await this.syncTitulosDaComissao(saved);
    return this.mapComissao(
      await this.loadComissaoParaMapa(saved.id, saved.tenantId),
      requester,
    );
  }

  async createTituloComissao(
    dto: CreateComissaoDto,
    requester: AuthenticatedUser,
  ) {
    this.assertWrite(requester);
    const comissao = await this.createComissao(dto, requester);
    const tenantId = resolveFinanceiroTenantId(requester);
    const titulos = await this.listTitulosDaComissao(comissao.id, tenantId);
    return { comissao, titulos };
  }

  async createComissaoComVendaAvulsa(
    dto: CreateComissaoVendaAvulsaDto,
    requester: AuthenticatedUser,
  ) {
    this.assertComissaoWrite(requester);
    const tenantId = resolveFinanceiroTenantId(requester);
    const isDraft = dto.status === FinanceiroComissaoStatus.rascunho;
    const clienteNome = dto.clienteNome.trim();
    if (!isDraft && (!dto.vgv || dto.vgv <= 0)) {
      throw new BadRequestException("Informe o valor da venda.");
    }
    if (!isDraft && !dto.dataVenda) {
      throw new BadRequestException("Informe a data da venda.");
    }
    if (!isDraft && !dto.corretorId) {
      throw new BadRequestException("Selecione o corretor.");
    }
    const corretorId = dto.corretorId || requester.id;
    const corretor = await this.prisma.user.findFirst({
      where: {
        id: corretorId,
        tenantId,
        status: UserStatus.ativo,
        role: {
          in: [Role.corretor, Role.treinee, Role.admin, Role.gerente],
        },
      },
      select: {
        id: true,
        name: true,
        equipeId: true,
        equipe: {
          select: {
            name: true,
            gerenteId: true,
            gerente: { select: { name: true } },
          },
        },
      },
    });
    if (!corretor) {
      throw new BadRequestException("Corretor inválido ou inativo.");
    }

    let empreendimento = "";
    if (dto.empreendimentoId) {
      const row = await this.prisma.empreendimento.findFirst({
        where: { id: dto.empreendimentoId, tenantId },
        select: { nome: true },
      });
      if (!row) {
        throw new BadRequestException("Empreendimento inválido.");
      }
      empreendimento = row.nome;
    }
    if (dto.construtoraId) {
      const row = await this.prisma.construtora.findFirst({
        where: { id: dto.construtoraId, tenantId },
        select: { id: true },
      });
      if (!row) {
        throw new BadRequestException("Construtora inválida.");
      }
    }

    const values = this.calculateComissaoDoLancamento(dto.vgv ?? 0, dto, {
      allowIncomplete: isDraft,
    });
    const premiacao = this.calculatePremiacao(dto, {
      allowIncomplete: isDraft,
    });
    const hoje = todayIsoBrasil();
    const dataVenda = parseDayStart(dto.dataVenda || hoje);
    let documentacaoId: string | undefined;
    if (dto.registrarDocumentacao === true && !isDraft) {
      const doc = await this.prisma.documentacao.create({
        data: {
          tenantId,
          autorId: requester.id,
          tipoContato: ContatoTipo.cliente,
          stageSituacao: "",
          nome: clienteNome,
          construtoraId: dto.construtoraId || null,
          empreendimentoId: dto.empreendimentoId || null,
          fonte: "Outro",
          origem: "lancamento",
          status1: "Aprovado",
          status2: "Vendido",
          corretorId: corretor.id,
          gerenteId: corretor.equipe?.gerenteId ?? null,
          dataVenda,
          vgv: dto.vgv ?? null,
        },
        select: { id: true },
      });
      documentacaoId = doc.id;
    }
    const row = await this.prisma.financeiroComissao.create({
      data: {
        tenantId,
        ...(documentacaoId ? { documentacaoId } : {}),
        corretorId: corretor.id,
        gerenteId: corretor.equipe?.gerenteId ?? null,
        equipeId: corretor.equipeId,
        corretor: corretor.name,
        gerente: corretor.equipe?.gerente.name ?? "",
        equipe: corretor.equipe?.name ?? "",
        empreendimento,
        cliente: clienteNome,
        dataVenda,
        dataPrevistaRecebimento: dto.semPrevisao
          ? null
          : parseDayStart(dto.dataPrevistaRecebimento || hoje),
        status: dto.status ?? FinanceiroComissaoStatus.pendente,
        observacao: (dto.observacao ?? "").trim(),
        ...(dto.notaFiscalId ? { notaFiscalId: dto.notaFiscalId } : {}),
        ...values,
        ...premiacao,
      },
    });
    const saved = await this.persistParcelasRecebimento(row, dto, {
      allowIncomplete: isDraft,
    });
    await this.syncTitulosDaComissao(saved);
    return this.mapComissao(
      await this.loadComissaoParaMapa(saved.id, saved.tenantId),
      requester,
    );
  }

  async createTituloComissaoAvulsa(
    dto: CreateComissaoVendaAvulsaDto,
    requester: AuthenticatedUser,
  ) {
    this.assertWrite(requester);
    const comissao = await this.createComissaoComVendaAvulsa(dto, requester);
    const tenantId = resolveFinanceiroTenantId(requester);
    const titulos = await this.listTitulosDaComissao(comissao.id, tenantId);
    return { comissao, titulos };
  }

  async updateComissao(
    id: string,
    dto: UpdateComissaoDto,
    requester: AuthenticatedUser,
  ) {
    this.assertComissaoWrite(requester);
    const existing = await this.findComissaoOrFail(id, requester);
    const nextStatus = dto.status ?? existing.status;
    const isDraft = nextStatus === FinanceiroComissaoStatus.rascunho;
    const tenantId = existing.tenantId;
    let corretorPatch: {
      corretorId: string;
      gerenteId: string | null;
      equipeId: string | null;
      corretor: string;
      gerente: string;
      equipe: string;
    } | null = null;
    if (dto.corretorId && !existing.documentacaoId) {
      const corretor = await this.prisma.user.findFirst({
        where: {
          id: dto.corretorId,
          tenantId,
          status: UserStatus.ativo,
          role: {
            in: [Role.corretor, Role.treinee, Role.admin, Role.gerente],
          },
        },
        select: {
          id: true,
          name: true,
          equipeId: true,
          equipe: {
            select: {
              name: true,
              gerenteId: true,
              gerente: { select: { name: true } },
            },
          },
        },
      });
      if (!corretor) {
        throw new BadRequestException("Corretor inválido ou inativo.");
      }
      corretorPatch = {
        corretorId: corretor.id,
        gerenteId: corretor.equipe?.gerenteId ?? null,
        equipeId: corretor.equipeId,
        corretor: corretor.name,
        gerente: corretor.equipe?.gerente.name ?? "",
        equipe: corretor.equipe?.name ?? "",
      };
    }
    let empreendimentoNome: string | undefined;
    if (dto.empreendimentoId && !existing.documentacaoId) {
      const emp = await this.prisma.empreendimento.findFirst({
        where: { id: dto.empreendimentoId, tenantId },
        select: { nome: true },
      });
      if (!emp) throw new BadRequestException("Empreendimento inválido.");
      empreendimentoNome = emp.nome;
    }
    const vgv = dto.vgv ?? Number(existing.vgv);
    if (!isDraft && vgv <= 0) {
      throw new BadRequestException("Informe o valor da venda.");
    }
    const fatiasUpdate = dto.fatias;
    const somasFatias = fatiasUpdate?.length
      ? somarFatiasPorPapel(fatiasUpdate)
      : null;
    if (fatiasUpdate?.length) {
      const erroFatias = validarFatiasComissao(fatiasUpdate);
      if (erroFatias) throw new BadRequestException(erroFatias);
    }
    const percentages = {
      percentualImobiliaria:
        dto.percentualImobiliaria ?? Number(existing.percentualImobiliaria),
      percentualIss: dto.percentualIss ?? Number(existing.percentualIss ?? 0),
      percentualTributos:
        dto.percentualTributos ?? Number(existing.percentualTributos),
      percentualCorretor:
        somasFatias?.percentualCorretor ??
        dto.percentualCorretor ??
        Number(existing.percentualCorretor),
      percentualGerente:
        somasFatias?.percentualGerente ??
        dto.percentualGerente ??
        Number(existing.percentualGerente),
      percentualCaixa: dto.percentualCaixa ?? Number(existing.percentualCaixa),
      percentualSocios:
        dto.percentualSocios ?? Number(existing.percentualSocios),
    };
    const values = this.calculateComissaoDoLancamento(
      vgv,
      {
        ...percentages,
        quantidadeParcelas: dto.quantidadeParcelas,
        parcelas: dto.parcelas,
      },
      { allowIncomplete: isDraft },
    );
    const premiacao = this.calculatePremiacao(
      {
        valorPremiacao: dto.valorPremiacao ?? Number(existing.valorPremiacao),
        percentualPremiacaoCorretor:
          dto.percentualPremiacaoCorretor ??
          Number(existing.percentualPremiacaoCorretor),
        percentualPremiacaoImposto:
          dto.percentualPremiacaoImposto ??
          Number(existing.percentualPremiacaoImposto),
        percentualPremiacaoImobiliaria:
          dto.percentualPremiacaoImobiliaria ??
          Number(existing.percentualPremiacaoImobiliaria),
        percentualPremiacaoGerente:
          dto.percentualPremiacaoGerente ??
          Number(existing.percentualPremiacaoGerente),
      },
      { allowIncomplete: isDraft },
    );
    const row = await this.prisma.financeiroComissao.update({
      where: { id },
      data: {
        ...values,
        ...premiacao,
        ...(corretorPatch ?? {}),
        ...(empreendimentoNome !== undefined
          ? { empreendimento: empreendimentoNome }
          : {}),
        ...(dto.clienteNome && !existing.documentacaoId
          ? { cliente: dto.clienteNome.trim() }
          : {}),
        ...(dto.dataVenda && !existing.documentacaoId
          ? { dataVenda: parseDayStart(dto.dataVenda) }
          : {}),
        ...(dto.semPrevisao
          ? { dataPrevistaRecebimento: null }
          : dto.dataPrevistaRecebimento
            ? {
                dataPrevistaRecebimento: parseDayStart(
                  dto.dataPrevistaRecebimento,
                ),
              }
            : {}),
        ...(dto.status ? { status: dto.status } : {}),
        ...(dto.observacao !== undefined
          ? { observacao: dto.observacao.trim() }
          : {}),
        ...(dto.notaFiscalId !== undefined
          ? { notaFiscalId: dto.notaFiscalId || null }
          : {}),
      },
    });
    if (
      existing.status === FinanceiroComissaoStatus.paga &&
      row.status !== FinanceiroComissaoStatus.paga
    ) {
      await this.reabrirTitulosDaComissao(row.id, row.tenantId);
    }
    const saved = await this.persistParcelasRecebimento(row, dto, {
      allowIncomplete: isDraft,
      keepExistingIfOmitted: true,
    });
    await this.persistFatiasDaComissao(saved, dto.fatias);
    if (dto.participantes?.length && existing.documentacaoId) {
      await this.atualizarParticipacaoDaVenda(
        existing.documentacaoId,
        existing.tenantId,
        dto.participantes,
      );
    }
    await this.syncTitulosDaComissao(saved);
    await this.sincronizarStatusComissaoPelosTitulos(saved.id, saved.tenantId);
    return this.mapComissao(
      await this.loadComissaoParaMapa(saved.id, saved.tenantId),
      requester,
    );
  }

  async pagarParcelaComissao(
    id: string,
    numero: number,
    dto: PagarParcelaComissaoDto,
    requester: AuthenticatedUser,
  ) {
    this.assertComissaoWrite(requester);
    const existing = await this.findComissaoOrFail(id, requester);
    if (existing.status === FinanceiroComissaoStatus.rascunho) {
      throw new BadRequestException(
        "Rascunho ainda não pode receber pagamento de parcela.",
      );
    }
    await this.syncTitulosDaComissao(existing);
    const tenantId = existing.tenantId;
    const parcelas = await this.prisma.financeiroComissaoParcela.findMany({
      where: { tenantId, comissaoId: id },
      orderBy: { numero: "asc" },
    });
    const total = Math.max(1, parcelas.length);
    if (!Number.isInteger(numero) || numero < 1 || numero > total) {
      throw new BadRequestException("Parcela inválida.");
    }
    const rotulo = rotuloParcelaTitulo(numero, total);
    const titulos = await this.prisma.financeiroTitulo.findMany({
      where: {
        tenantId,
        comissaoId: id,
        tipo: FinanceiroTituloTipo.receber,
        parcela: rotulo,
      },
    });
    if (titulos.length === 0) {
      throw new BadRequestException(
        "Esta parcela não possui títulos de recebimento.",
      );
    }
    if (
      titulos.every((titulo) => titulo.status === FinanceiroTituloStatus.pago)
    ) {
      throw new BadRequestException("Esta parcela já está paga.");
    }
    const abertos = titulos.filter(
      (titulo) =>
        titulo.status !== FinanceiroTituloStatus.pago &&
        titulo.status !== FinanceiroTituloStatus.cancelado,
    );
    if (abertos.length === 0) {
      throw new BadRequestException("Esta parcela já está paga.");
    }
    for (const titulo of abertos) {
      await this.baixarTitulo(titulo.id, dto, requester);
    }
    const saved = await this.prisma.financeiroComissao.findFirstOrThrow({
      where: { id, tenantId },
      include: {
        parcelas: { orderBy: { numero: "asc" } },
        titulos: {
          select: {
            id: true,
            tipo: true,
            parcela: true,
            status: true,
            valor: true,
            vencimento: true,
            dataPagamento: true,
            comissaoPapel: true,
          },
        },
      },
    });
    return this.mapComissao(saved, requester);
  }

  async pagarObrigacaoComissao(
    id: string,
    papel: string,
    dto: PagarParcelaComissaoDto,
    requester: AuthenticatedUser,
  ) {
    this.assertComissaoWrite(requester);
    const papeis = new Set([
      "corretor",
      "gerente",
      "iss",
      "tributos",
      "premiacao_corretor",
      "premiacao_imposto",
      "premiacao_gerente",
    ]);
    if (!papeis.has(papel)) {
      throw new BadRequestException("Pagamento de comissão inválido.");
    }
    const existing = await this.findComissaoOrFail(id, requester);
    if (existing.status === FinanceiroComissaoStatus.rascunho) {
      throw new BadRequestException(
        "Rascunho ainda não pode registrar pagamento.",
      );
    }
    await this.syncTitulosDaComissao(existing);
    const titulos = await this.prisma.financeiroTitulo.findMany({
      where: {
        tenantId: existing.tenantId,
        comissaoId: id,
        tipo: FinanceiroTituloTipo.pagar,
        comissaoPapel: papel,
      },
    });
    if (titulos.length === 0) {
      throw new BadRequestException(
        "Esta comissão não possui esse pagamento em aberto.",
      );
    }
    const abertos = titulos.filter(
      (titulo) =>
        titulo.status !== FinanceiroTituloStatus.pago &&
        titulo.status !== FinanceiroTituloStatus.cancelado,
    );
    if (abertos.length === 0) {
      throw new BadRequestException("Este pagamento já foi registrado.");
    }
    for (const titulo of abertos) {
      await this.baixarTitulo(titulo.id, dto, requester);
    }
    return this.mapComissao(
      await this.loadComissaoParaMapa(id, existing.tenantId),
      requester,
    );
  }

  async removeComissao(id: string, requester: AuthenticatedUser) {
    this.assertComissaoWrite(requester);
    const existing = await this.findComissaoOrFail(id, requester);
    await this.removeTitulosDaComissao(existing.id, existing.tenantId);
    await this.prisma.financeiroComissao.delete({ where: { id } });
    return { ok: true };
  }

  // ─── Resumos ─────────────────────────────────────────────────

  async visaoGeral(
    requester: AuthenticatedUser,
    query: QueryVisaoGeralDto = {},
  ) {
    this.assertAccess(requester);
    const tenantId = resolveFinanceiroTenantId(requester);
    const now = new Date();
    const brasil = new Date(now.getTime() - BRASIL_UTC_OFFSET_MS);
    const y = query.ano ?? brasil.getUTCFullYear();
    const mesFiltro =
      query.mes != null && Number(query.mes) >= 1 && Number(query.mes) <= 12
        ? Number(query.mes)
        : undefined;
    const bounds = slackBoundsVisao(y, mesFiltro);
    const mesAnt =
      mesFiltro != null ? (mesFiltro === 1 ? 12 : mesFiltro - 1) : undefined;
    const anoAnt = mesFiltro != null ? (mesFiltro === 1 ? y - 1 : y) : y - 1;
    const boundsAnt = slackBoundsVisao(anoAnt, mesAnt);

    await this.syncTitulosAtrasados(tenantId).catch(() => undefined);

    const [
      movJanela,
      movJanelaAnt,
      titulosReceber,
      titulosPagar,
      movAbertosParceiro,
      comissoesJanela,
      titulosInadimplentes,
    ] = await Promise.all([
      this.prisma.financeiroMovimento.findMany({
        where: {
          tenantId,
          data: { gte: bounds.gte, lt: bounds.lt },
          status: { not: FinanceiroTituloStatus.cancelado },
        },
        include: { titulo: { select: { comissaoId: true } } },
      }),
      this.prisma.financeiroMovimento.findMany({
        where: {
          tenantId,
          data: { gte: boundsAnt.gte, lt: boundsAnt.lt },
          status: { not: FinanceiroTituloStatus.cancelado },
        },
        include: { titulo: { select: { comissaoId: true } } },
      }),
      this.prisma.financeiroTitulo.findMany({
        where: {
          tenantId,
          tipo: FinanceiroTituloTipo.receber,
          status: {
            in: [
              FinanceiroTituloStatus.aberto,
              FinanceiroTituloStatus.atrasado,
            ],
          },
          vencimento: { gte: bounds.gte, lt: bounds.lt },
          comissaoId: null,
        },
      }),
      this.prisma.financeiroTitulo.findMany({
        where: {
          tenantId,
          tipo: FinanceiroTituloTipo.pagar,
          status: {
            in: [
              FinanceiroTituloStatus.aberto,
              FinanceiroTituloStatus.atrasado,
            ],
          },
          vencimento: { gte: bounds.gte, lt: bounds.lt },
        },
      }),
      this.prisma.financeiroMovimento.findMany({
        where: {
          tenantId,
          parceiroId: { not: null },
          status: {
            in: [
              FinanceiroTituloStatus.aberto,
              FinanceiroTituloStatus.atrasado,
            ],
          },
        },
        select: { tipo: true, valor: true },
      }),
      this.prisma.financeiroTitulo.findMany({
        where: {
          tenantId,
          tipo: FinanceiroTituloTipo.receber,
          comissaoId: { not: null },
          status: {
            in: [
              FinanceiroTituloStatus.aberto,
              FinanceiroTituloStatus.atrasado,
            ],
          },
          vencimento: { gte: bounds.gte, lt: bounds.lt },
        },
        orderBy: [{ valor: "desc" }, { vencimento: "asc" }],
      }),
      this.prisma.financeiroTitulo.findMany({
        where: {
          tenantId,
          status: {
            in: [
              FinanceiroTituloStatus.aberto,
              FinanceiroTituloStatus.atrasado,
            ],
          },
          vencimento: { lt: parseDayStart(todayIsoBrasil()) },
        },
        select: { tipo: true, valor: true },
      }),
    ]);

    const movMes = movJanela.filter((r) =>
      noPeriodoVisao(r.data, y, mesFiltro),
    );
    const movAnt = movJanelaAnt.filter((r) =>
      noPeriodoVisao(r.data, anoAnt, mesAnt),
    );
    const aReceberValor = titulosReceber
      .filter((t) => noPeriodoVisao(t.vencimento, y, mesFiltro))
      .reduce((s, t) => s + t.valor, 0);
    const aPagarValor = titulosPagar
      .filter((t) => noPeriodoVisao(t.vencimento, y, mesFiltro))
      .reduce((s, t) => s + t.valor, 0);
    const somaInadimplente = (tipo: FinanceiroTituloTipo) =>
      titulosInadimplentes
        .filter((t) => t.tipo === tipo)
        .reduce((s, t) => s + t.valor, 0);
    const inadimplenteReceber = somaInadimplente(FinanceiroTituloTipo.receber);
    const inadimplentePagar = somaInadimplente(FinanceiroTituloTipo.pagar);
    const comissoesAReceberMes = comissoesJanela.filter((t) =>
      noPeriodoVisao(t.vencimento, y, mesFiltro),
    );

    const sumTipo = (
      rows: { tipo: FinanceiroMovimentoTipo; valor: number }[],
      tipo: FinanceiroMovimentoTipo,
    ) => rows.filter((r) => r.tipo === tipo).reduce((s, r) => s + r.valor, 0);

    const semComissao = <
      T extends {
        descricao: string;
        categoria: string;
        centro: string;
        titulo?: { comissaoId: string | null } | null;
      },
    >(
      rows: T[],
    ) => rows.filter((r) => !this.isMovimentoComissao(r));
    const receitasMes =
      sumTipo(movMes, FinanceiroMovimentoTipo.entrada) + aReceberValor;
    const despesasMes =
      sumTipo(semComissao(movMes), FinanceiroMovimentoTipo.saida) + aPagarValor;
    const receitasAnt = sumTipo(movAnt, FinanceiroMovimentoTipo.entrada);
    const despesasAnt = sumTipo(
      semComissao(movAnt),
      FinanceiroMovimentoTipo.saida,
    );
    const resultadoMes = receitasMes - despesasMes;
    const resultadoAnt = receitasAnt - despesasAnt;
    const resolvedNatureza = await this.despesaNaturezaResolver(tenantId);
    const sumNatureza = (
      rows: {
        tipo: FinanceiroMovimentoTipo;
        valor: number;
        centro: string;
        categoria: string;
        natureza: FinanceiroDespesaNatureza | null;
      }[],
      bucket: "fixa" | "variavel" | "outros",
    ) =>
      rows
        .filter((r) => r.tipo === FinanceiroMovimentoTipo.saida)
        .filter((r) => !this.isMovimentoComissao(r))
        .filter(
          (r) => this.classifyDespesaBucket(resolvedNatureza(r)) === bucket,
        )
        .reduce((s, r) => s + r.valor, 0);
    const pagarNoPeriodo = titulosPagar.filter((t) =>
      noPeriodoVisao(t.vencimento, y, mesFiltro),
    );
    const somaPagar = (bucket: "fixa" | "variavel" | "outros") =>
      pagarNoPeriodo
        .filter((t) => this.classifyDespesaBucket(t.natureza) === bucket)
        .reduce((s, t) => s + t.valor, 0);
    const despesasFixaMes = sumNatureza(movMes, "fixa") + somaPagar("fixa");
    const despesasVariavelMes =
      sumNatureza(movMes, "variavel") + somaPagar("variavel");
    const despesasOutrosMes =
      sumNatureza(movMes, "outros") + somaPagar("outros");

    const mapPipelineItem = (row: (typeof movMes)[number]) => ({
      id: row.id,
      descricao: row.descricao,
      valor: row.valor,
      data: isoDateOnly(row.data),
      centro: row.centro || row.categoria || "",
      parceiro: row.parceiroNome,
      status: row.status,
    });
    const saidasMes = movMes.filter(
      (r) =>
        r.tipo === FinanceiroMovimentoTipo.saida &&
        !this.isMovimentoComissao(r),
    );
    const comissoesPagasMes = movMes.filter(
      (r) =>
        r.tipo === FinanceiroMovimentoTipo.saida && this.isMovimentoComissao(r),
    );
    const comissoesAReceberMesValor = comissoesAReceberMes.reduce(
      (s, t) => s + t.valor,
      0,
    );
    const tituloPipeline = (row: (typeof pagarNoPeriodo)[number]) => ({
      id: row.id,
      descricao: row.descricao,
      valor: row.valor,
      data: isoDateOnly(row.vencimento),
      centro: row.centro || row.categoria || "",
      parceiro: row.parceiroNome,
      status: row.status,
    });
    const pipelineDoBucket = (bucket: "fixa" | "variavel" | "outros") =>
      [
        ...saidasMes
          .filter(
            (r) => this.classifyDespesaBucket(resolvedNatureza(r)) === bucket,
          )
          .map(mapPipelineItem),
        ...pagarNoPeriodo
          .filter((t) => this.classifyDespesaBucket(t.natureza) === bucket)
          .map(tituloPipeline),
      ]
        .sort((a, b) => b.valor - a.valor)
        .slice(0, 40);
    const despesasPipeline = {
      fixas: pipelineDoBucket("fixa"),
      variaveis: pipelineDoBucket("variavel"),
      outros: pipelineDoBucket("outros"),
      comissoes: [
        ...comissoesAReceberMes.map((row) => ({
          id: row.id,
          descricao: row.descricao,
          valor: row.valor,
          data: isoDateOnly(row.vencimento),
          centro: row.centro || row.categoria || "",
          parceiro: row.parceiroNome,
          status: row.status,
          comissaoId: row.comissaoId,
        })),
        ...comissoesPagasMes.map((row) => ({
          id: row.id,
          descricao: row.descricao,
          valor: row.valor,
          data: isoDateOnly(row.data),
          centro: row.centro || row.categoria || "",
          parceiro: row.parceiroNome,
          status: row.status,
          comissaoId: row.titulo?.comissaoId ?? null,
        })),
      ]
        .sort((a, b) => b.valor - a.valor)
        .slice(0, 40),
    };

    const evolucao = (atual: number, anterior: number): number | null => {
      if (anterior === 0) return atual === 0 ? 0 : null;
      return Number((((atual - anterior) / anterior) * 100).toFixed(1));
    };

    const mesesResumo = await this.buildMesesResumo(tenantId, y);
    const saldoAtual = movAbertosParceiro.reduce((acc, m) => {
      return m.tipo === FinanceiroMovimentoTipo.entrada
        ? acc + m.valor
        : acc - m.valor;
    }, 0);
    // Centros de despesa/recebimento são exclusivos da imobiliária.
    const centros =
      requester.role === Role.super_admin
        ? []
        : await this.buildCentros(tenantId);

    return {
      kpis: {
        saldoAtual,
        receitasMes,
        despesasMes,
        despesasFixaMes,
        despesasVariavelMes,
        despesasOutrosMes,
        comissoesAReceberMes: comissoesAReceberMesValor,
        aReceber: aReceberValor,
        aPagar: aPagarValor,
        inadimplenteReceber,
        inadimplentePagar,
        inadimplente: inadimplenteReceber + inadimplentePagar,
        resultadoMes,
        evolucaoReceitas: evolucao(receitasMes, receitasAnt),
        evolucaoDespesas: evolucao(despesasMes, despesasAnt),
        evolucaoResultado: evolucao(resultadoMes, resultadoAnt),
      },
      mesesResumo,
      centros,
      despesasPipeline,
    };
  }

  async fluxoCaixa(requester: AuthenticatedUser, query: QueryFluxoCaixaDto) {
    this.assertAccess(requester);
    const tenantId = resolveFinanceiroTenantId(requester);
    const granularidade: FluxoGranularidade = query.granularidade ?? "dia";
    const today = todayIsoBrasil();
    const from = query.from?.slice(0, 10) ?? startOfMonthIso(today);
    const to = query.to?.slice(0, 10) ?? endOfMonthIso(today);
    if (from > to) {
      throw new BadRequestException("Data inicial maior que a final.");
    }

    const eventos = await this.collectFluxoEventos(tenantId, from, to);
    const buckets = this.buildFluxoBuckets(from, to, granularidade);

    type Acc = {
      entradasRealizadas: number;
      saidasRealizadas: number;
      entradasPrevistas: number;
      saidasPrevistas: number;
    };
    const byKey = new Map<string, Acc>();
    for (const b of buckets) {
      byKey.set(b.chave, {
        entradasRealizadas: 0,
        saidasRealizadas: 0,
        entradasPrevistas: 0,
        saidasPrevistas: 0,
      });
    }

    for (const ev of eventos) {
      const meta = this.bucketMetaForDate(ev.data, granularidade);
      const acc = byKey.get(meta.chave);
      if (!acc) continue;
      if (ev.natureza === "realizado") {
        if (ev.tipo === "entrada") acc.entradasRealizadas += ev.valor;
        else acc.saidasRealizadas += ev.valor;
      } else {
        if (ev.tipo === "entrada") acc.entradasPrevistas += ev.valor;
        else acc.saidasPrevistas += ev.valor;
      }
    }

    let saldoRealizado = 0;
    let saldoProjetado = 0;
    return buckets.map((b) => {
      const v = byKey.get(b.chave)!;
      const liquidoReal = v.entradasRealizadas - v.saidasRealizadas;
      const liquidoPrev = v.entradasPrevistas - v.saidasPrevistas;
      saldoRealizado += liquidoReal;
      saldoProjetado += liquidoReal + liquidoPrev;
      return {
        chave: b.chave,
        label: b.label,
        inicio: b.inicio,
        fim: b.fim,
        entradasRealizadas: v.entradasRealizadas,
        saidasRealizadas: v.saidasRealizadas,
        entradasPrevistas: v.entradasPrevistas,
        saidasPrevistas: v.saidasPrevistas,
        saldoRealizado,
        saldoProjetado,
        // Compat com UI antiga / gráficos simples
        dia: b.chave,
        entradas: v.entradasRealizadas + v.entradasPrevistas,
        saidas: v.saidasRealizadas + v.saidasPrevistas,
        saldo: saldoProjetado,
      };
    });
  }

  async fluxoCaixaItens(
    requester: AuthenticatedUser,
    from?: string,
    to?: string,
  ) {
    this.assertAccess(requester);
    const tenantId = resolveFinanceiroTenantId(requester);
    const today = todayIsoBrasil();
    const start = from?.slice(0, 10) ?? today;
    const end = to?.slice(0, 10) ?? start;
    const eventos = await this.collectFluxoEventos(tenantId, start, end);
    return eventos.sort((a, b) => a.data.localeCompare(b.data));
  }

  async centrosDespesa(requester: AuthenticatedUser) {
    this.assertAccess(requester);
    this.assertTenantCentrosModule(requester);
    const tenantId = resolveFinanceiroTenantId(requester);
    return this.buildCentros(tenantId);
  }

  // ─── Tipos de despesa (fixa / variável) ─────────────────────

  async listDespesaTipos(
    requester: AuthenticatedUser,
    natureza?: FinanceiroDespesaNatureza,
  ) {
    this.assertAccess(requester);
    this.assertTenantCentrosModule(requester);
    const tenantId = resolveFinanceiroTenantId(requester);
    await this.ensureDefaultDespesaCategorias(tenantId);
    await this.cleanupReceitaTiposFromDespesas(tenantId);
    await this.unifyCentroIntoCategoria(tenantId);
    const competencia = competenciaAtualBrasil();
    const { gte, lt } = this.competenciaDateBounds(competencia);
    const rows = await this.prisma.financeiroDespesaTipo.findMany({
      where: {
        tenantId,
        ...(natureza ? { natureza } : {}),
      },
      include: {
        _count: { select: { despesas: true } },
        despesas: {
          where: {
            ativo: true,
            OR: [{ competencia }, { competencia: "", data: { gte, lt } }],
          },
          select: { valor: true },
        },
      },
      orderBy: [{ natureza: "asc" }, { nome: "asc" }],
    });
    return rows.map((r) => this.mapDespesaTipo(r));
  }

  async createDespesaTipo(
    dto: CreateDespesaTipoDto,
    requester: AuthenticatedUser,
  ) {
    this.assertWrite(requester);
    this.assertTenantCentrosModule(requester);
    const tenantId = resolveFinanceiroTenantId(requester);
    const nome = dto.nome.trim();
    try {
      const row = await this.prisma.financeiroDespesaTipo.create({
        data: {
          tenantId,
          nome,
          natureza: dto.natureza,
          orcadoMensal: dto.orcadoMensal ?? 0,
          ativo: dto.ativo ?? true,
        },
        include: {
          _count: { select: { despesas: true } },
          despesas: { where: { ativo: true }, select: { valor: true } },
        },
      });
      return this.mapDespesaTipo(row);
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002"
      ) {
        throw new BadRequestException(
          "Já existe um tipo com este nome nesta natureza.",
        );
      }
      throw err;
    }
  }

  async updateDespesaTipo(
    id: string,
    dto: UpdateDespesaTipoDto,
    requester: AuthenticatedUser,
  ) {
    this.assertWrite(requester);
    this.assertTenantCentrosModule(requester);
    await this.findDespesaTipoOrFail(id, requester);
    try {
      const row = await this.prisma.financeiroDespesaTipo.update({
        where: { id },
        data: {
          ...(dto.nome !== undefined ? { nome: dto.nome.trim() } : {}),
          ...(dto.natureza !== undefined ? { natureza: dto.natureza } : {}),
          ...(dto.orcadoMensal !== undefined
            ? { orcadoMensal: dto.orcadoMensal }
            : {}),
          ...(dto.ativo !== undefined ? { ativo: dto.ativo } : {}),
        },
        include: {
          _count: { select: { despesas: true } },
          despesas: { where: { ativo: true }, select: { valor: true } },
        },
      });
      return this.mapDespesaTipo(row);
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002"
      ) {
        throw new BadRequestException(
          "Já existe um tipo com este nome nesta natureza.",
        );
      }
      throw err;
    }
  }

  async removeDespesaTipo(id: string, requester: AuthenticatedUser) {
    this.assertWrite(requester);
    this.assertTenantCentrosModule(requester);
    await this.findDespesaTipoOrFail(id, requester);
    await this.prisma.financeiroDespesaTipo.delete({ where: { id } });
    return { ok: true };
  }

  // ─── Despesas ────────────────────────────────────────────────

  listDespesas(
    requester: AuthenticatedUser,
    natureza?: FinanceiroDespesaNatureza,
  ) {
    this.assertAccess(requester);
    this.assertTenantCentrosModule(requester);
    const tenantId = resolveFinanceiroTenantId(requester);
    return this.prisma.financeiroDespesa
      .findMany({
        where: {
          tenantId,
          ...(natureza ? { tipo: { natureza } } : {}),
        },
        include: {
          tipo: { select: { id: true, nome: true, natureza: true } },
        },
        orderBy: { data: "desc" },
      })
      .then((rows) => rows.map((r) => this.mapDespesa(r)));
  }

  async createDespesa(dto: CreateDespesaDto, requester: AuthenticatedUser) {
    this.assertWrite(requester);
    this.assertTenantCentrosModule(requester);
    const tenantId = resolveFinanceiroTenantId(requester);
    const tipo = await this.findDespesaTipoOrFail(dto.tipoId, requester);
    if (!tipo.ativo) {
      throw new BadRequestException("Tipo de despesa inativo.");
    }
    const competencia =
      dto.competencia?.trim() || competenciaFromIsoDate(dto.data);
    const recorrentePadrao =
      tipo.natureza === FinanceiroDespesaNatureza.fixa ||
      tipo.natureza === FinanceiroDespesaNatureza.fixa_variavel;
    const recorrente = dto.recorrente ?? recorrentePadrao;
    if (recorrente && tipo.natureza === FinanceiroDespesaNatureza.variavel) {
      throw new BadRequestException(
        "Despesas variáveis não podem ser marcadas como recorrentes.",
      );
    }
    const row = await this.prisma.financeiroDespesa.create({
      data: {
        tenantId,
        tipoId: dto.tipoId,
        descricao: dto.descricao.trim(),
        valor: dto.valor,
        data: parseDayStart(dto.data),
        competencia,
        recorrente,
        observacao: dto.observacao?.trim() || "",
        ativo: dto.ativo ?? true,
      },
      include: {
        tipo: { select: { id: true, nome: true, natureza: true } },
      },
    });
    return this.mapDespesa(row);
  }

  async updateDespesa(
    id: string,
    dto: UpdateDespesaDto,
    requester: AuthenticatedUser,
  ) {
    this.assertWrite(requester);
    this.assertTenantCentrosModule(requester);
    const existing = await this.findDespesaOrFail(id, requester);
    let tipoNatureza = existing.tipo.natureza;
    if (dto.tipoId) {
      const tipo = await this.findDespesaTipoOrFail(dto.tipoId, requester);
      if (!tipo.ativo) {
        throw new BadRequestException("Tipo de despesa inativo.");
      }
      tipoNatureza = tipo.natureza;
    }
    if (
      dto.recorrente === true &&
      tipoNatureza === FinanceiroDespesaNatureza.variavel
    ) {
      throw new BadRequestException(
        "Despesas variáveis não podem ser marcadas como recorrentes.",
      );
    }
    const dataIso =
      dto.data !== undefined
        ? dto.data.slice(0, 10)
        : isoDateOnly(existing.data);
    const competencia =
      dto.competencia?.trim() ||
      (dto.data !== undefined ? competenciaFromIsoDate(dataIso) : undefined);
    const row = await this.prisma.financeiroDespesa.update({
      where: { id },
      data: {
        ...(dto.tipoId !== undefined ? { tipoId: dto.tipoId } : {}),
        ...(dto.descricao !== undefined
          ? { descricao: dto.descricao.trim() }
          : {}),
        ...(dto.valor !== undefined ? { valor: dto.valor } : {}),
        ...(dto.data !== undefined ? { data: parseDayStart(dto.data) } : {}),
        ...(competencia !== undefined ? { competencia } : {}),
        ...(dto.recorrente !== undefined ? { recorrente: dto.recorrente } : {}),
        ...(dto.observacao !== undefined
          ? { observacao: dto.observacao.trim() }
          : {}),
        ...(dto.ativo !== undefined ? { ativo: dto.ativo } : {}),
      },
      include: {
        tipo: { select: { id: true, nome: true, natureza: true } },
      },
    });
    return this.mapDespesa(row);
  }

  async removeDespesa(id: string, requester: AuthenticatedUser) {
    this.assertWrite(requester);
    this.assertTenantCentrosModule(requester);
    await this.findDespesaOrFail(id, requester);
    await this.prisma.financeiroDespesa.delete({ where: { id } });
    return { ok: true };
  }

  async renovarDespesasMes(
    dto: RenovarDespesasDto,
    requester: AuthenticatedUser,
  ) {
    this.assertWrite(requester);
    this.assertTenantCentrosModule(requester);
    const tenantId = resolveFinanceiroTenantId(requester);
    const competencia = dto.competencia.trim();
    const [y, m] = competencia.split("-").map(Number);
    if (!y || !m) {
      throw new BadRequestException("Competência inválida.");
    }

    const raizes = await this.prisma.financeiroDespesa.findMany({
      where: {
        tenantId,
        ativo: true,
        recorrente: true,
        origemId: null,
        tipo: {
          natureza: {
            in: [
              FinanceiroDespesaNatureza.fixa,
              FinanceiroDespesaNatureza.fixa_variavel,
            ],
          },
        },
      },
      include: {
        tipo: { select: { id: true, nome: true, natureza: true, ativo: true } },
      },
      orderBy: { data: "desc" },
    });

    const criadas = [];
    let ignoradas = 0;

    for (const raiz of raizes) {
      if (!raiz.tipo.ativo) {
        ignoradas += 1;
        continue;
      }
      const serieIds = { OR: [{ id: raiz.id }, { origemId: raiz.id }] };
      const jaExiste = await this.prisma.financeiroDespesa.findFirst({
        where: {
          tenantId,
          competencia,
          ...serieIds,
        },
        select: { id: true },
      });
      if (jaExiste) {
        ignoradas += 1;
        continue;
      }

      const ultima = await this.prisma.financeiroDespesa.findFirst({
        where: { tenantId, ...serieIds },
        orderBy: [{ competencia: "desc" }, { data: "desc" }],
      });
      const template = ultima ?? raiz;
      const day = Math.min(
        Number(isoDateOnly(template.data).slice(8, 10)) || 1,
        28,
      );
      const row = await this.prisma.financeiroDespesa.create({
        data: {
          tenantId,
          tipoId: template.tipoId,
          descricao: template.descricao,
          valor: template.valor,
          data: dataFromCompetencia(competencia, day),
          competencia,
          recorrente: true,
          origemId: raiz.id,
          observacao: template.observacao,
          ativo: true,
        },
        include: {
          tipo: { select: { id: true, nome: true, natureza: true } },
        },
      });
      criadas.push(this.mapDespesa(row));
    }

    return {
      competencia,
      criadas: criadas.length,
      ignoradas,
      despesas: criadas,
    };
  }

  // ─── Tipos de recebimento ────────────────────────────────────

  async listRecebimentoTipos(
    requester: AuthenticatedUser,
    natureza?: FinanceiroDespesaNatureza,
  ) {
    this.assertAccess(requester);
    this.assertTenantCentrosModule(requester);
    const tenantId = resolveFinanceiroTenantId(requester);
    await this.ensureDefaultRecebimentoCategorias(tenantId);
    const competencia = competenciaAtualBrasil();
    const { gte, lt } = this.competenciaDateBounds(competencia);
    const rows = await this.prisma.financeiroRecebimentoTipo.findMany({
      where: {
        tenantId,
        ...(natureza ? { natureza } : {}),
      },
      include: {
        _count: { select: { recebimentos: true } },
        recebimentos: {
          where: {
            ativo: true,
            OR: [{ competencia }, { competencia: "", data: { gte, lt } }],
          },
          select: { valor: true },
        },
      },
      orderBy: [{ natureza: "asc" }, { nome: "asc" }],
    });
    return rows.map((r) => this.mapRecebimentoTipo(r));
  }

  async createRecebimentoTipo(
    dto: CreateRecebimentoTipoDto,
    requester: AuthenticatedUser,
  ) {
    this.assertWrite(requester);
    this.assertTenantCentrosModule(requester);
    const tenantId = resolveFinanceiroTenantId(requester);
    const nome = dto.nome.trim();
    try {
      const row = await this.prisma.financeiroRecebimentoTipo.create({
        data: {
          tenantId,
          nome,
          natureza: dto.natureza,
          orcadoMensal: dto.orcadoMensal ?? 0,
          ativo: dto.ativo ?? true,
        },
        include: {
          _count: { select: { recebimentos: true } },
          recebimentos: { where: { ativo: true }, select: { valor: true } },
        },
      });
      return this.mapRecebimentoTipo(row);
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002"
      ) {
        throw new BadRequestException(
          "Já existe um tipo com este nome nesta natureza.",
        );
      }
      throw err;
    }
  }

  async updateRecebimentoTipo(
    id: string,
    dto: UpdateRecebimentoTipoDto,
    requester: AuthenticatedUser,
  ) {
    this.assertWrite(requester);
    this.assertTenantCentrosModule(requester);
    await this.findRecebimentoTipoOrFail(id, requester);
    try {
      const row = await this.prisma.financeiroRecebimentoTipo.update({
        where: { id },
        data: {
          ...(dto.nome !== undefined ? { nome: dto.nome.trim() } : {}),
          ...(dto.natureza !== undefined ? { natureza: dto.natureza } : {}),
          ...(dto.orcadoMensal !== undefined
            ? { orcadoMensal: dto.orcadoMensal }
            : {}),
          ...(dto.ativo !== undefined ? { ativo: dto.ativo } : {}),
        },
        include: {
          _count: { select: { recebimentos: true } },
          recebimentos: { where: { ativo: true }, select: { valor: true } },
        },
      });
      return this.mapRecebimentoTipo(row);
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === "P2002"
      ) {
        throw new BadRequestException(
          "Já existe um tipo com este nome nesta natureza.",
        );
      }
      throw err;
    }
  }

  async removeRecebimentoTipo(id: string, requester: AuthenticatedUser) {
    this.assertWrite(requester);
    this.assertTenantCentrosModule(requester);
    await this.findRecebimentoTipoOrFail(id, requester);
    await this.prisma.financeiroRecebimentoTipo.delete({ where: { id } });
    return { ok: true };
  }

  // ─── Recebimentos ────────────────────────────────────────────

  listRecebimentos(
    requester: AuthenticatedUser,
    natureza?: FinanceiroDespesaNatureza,
  ) {
    this.assertAccess(requester);
    this.assertTenantCentrosModule(requester);
    const tenantId = resolveFinanceiroTenantId(requester);
    return this.prisma.financeiroRecebimento
      .findMany({
        where: {
          tenantId,
          ...(natureza ? { tipo: { natureza } } : {}),
        },
        include: {
          tipo: { select: { id: true, nome: true, natureza: true } },
        },
        orderBy: { data: "desc" },
      })
      .then((rows) => rows.map((r) => this.mapRecebimento(r)));
  }

  async createRecebimento(
    dto: CreateRecebimentoDto,
    requester: AuthenticatedUser,
  ) {
    this.assertWrite(requester);
    this.assertTenantCentrosModule(requester);
    const tenantId = resolveFinanceiroTenantId(requester);
    const tipo = await this.findRecebimentoTipoOrFail(dto.tipoId, requester);
    if (!tipo.ativo) {
      throw new BadRequestException("Tipo de recebimento inativo.");
    }
    const competencia =
      dto.competencia?.trim() || competenciaFromIsoDate(dto.data);
    const recorrentePadrao =
      tipo.natureza === FinanceiroDespesaNatureza.fixa ||
      tipo.natureza === FinanceiroDespesaNatureza.fixa_variavel;
    const recorrente = dto.recorrente ?? recorrentePadrao;
    if (recorrente && tipo.natureza === FinanceiroDespesaNatureza.variavel) {
      throw new BadRequestException(
        "Recebimentos variáveis não podem ser marcados como recorrentes.",
      );
    }
    const row = await this.prisma.financeiroRecebimento.create({
      data: {
        tenantId,
        tipoId: dto.tipoId,
        descricao: dto.descricao.trim(),
        valor: dto.valor,
        data: parseDayStart(dto.data),
        competencia,
        recorrente,
        observacao: dto.observacao?.trim() || "",
        ativo: dto.ativo ?? true,
      },
      include: {
        tipo: { select: { id: true, nome: true, natureza: true } },
      },
    });
    return this.mapRecebimento(row);
  }

  async updateRecebimento(
    id: string,
    dto: UpdateRecebimentoDto,
    requester: AuthenticatedUser,
  ) {
    this.assertWrite(requester);
    this.assertTenantCentrosModule(requester);
    const existing = await this.findRecebimentoOrFail(id, requester);
    let tipoNatureza = existing.tipo.natureza;
    if (dto.tipoId) {
      const tipo = await this.findRecebimentoTipoOrFail(dto.tipoId, requester);
      if (!tipo.ativo) {
        throw new BadRequestException("Tipo de recebimento inativo.");
      }
      tipoNatureza = tipo.natureza;
    }
    if (
      dto.recorrente === true &&
      tipoNatureza === FinanceiroDespesaNatureza.variavel
    ) {
      throw new BadRequestException(
        "Recebimentos variáveis não podem ser marcados como recorrentes.",
      );
    }
    const dataIso =
      dto.data !== undefined
        ? dto.data.slice(0, 10)
        : isoDateOnly(existing.data);
    const competencia =
      dto.competencia?.trim() ||
      (dto.data !== undefined ? competenciaFromIsoDate(dataIso) : undefined);
    const row = await this.prisma.financeiroRecebimento.update({
      where: { id },
      data: {
        ...(dto.tipoId !== undefined ? { tipoId: dto.tipoId } : {}),
        ...(dto.descricao !== undefined
          ? { descricao: dto.descricao.trim() }
          : {}),
        ...(dto.valor !== undefined ? { valor: dto.valor } : {}),
        ...(dto.data !== undefined ? { data: parseDayStart(dto.data) } : {}),
        ...(competencia !== undefined ? { competencia } : {}),
        ...(dto.recorrente !== undefined ? { recorrente: dto.recorrente } : {}),
        ...(dto.observacao !== undefined
          ? { observacao: dto.observacao.trim() }
          : {}),
        ...(dto.ativo !== undefined ? { ativo: dto.ativo } : {}),
      },
      include: {
        tipo: { select: { id: true, nome: true, natureza: true } },
      },
    });
    return this.mapRecebimento(row);
  }

  async removeRecebimento(id: string, requester: AuthenticatedUser) {
    this.assertWrite(requester);
    this.assertTenantCentrosModule(requester);
    await this.findRecebimentoOrFail(id, requester);
    await this.prisma.financeiroRecebimento.delete({ where: { id } });
    return { ok: true };
  }

  async renovarRecebimentosMes(
    dto: RenovarRecebimentosDto,
    requester: AuthenticatedUser,
  ) {
    this.assertWrite(requester);
    this.assertTenantCentrosModule(requester);
    const tenantId = resolveFinanceiroTenantId(requester);
    const competencia = dto.competencia.trim();
    const [y, m] = competencia.split("-").map(Number);
    if (!y || !m) {
      throw new BadRequestException("Competência inválida.");
    }

    const raizes = await this.prisma.financeiroRecebimento.findMany({
      where: {
        tenantId,
        ativo: true,
        recorrente: true,
        origemId: null,
        tipo: {
          natureza: {
            in: [
              FinanceiroDespesaNatureza.fixa,
              FinanceiroDespesaNatureza.fixa_variavel,
            ],
          },
        },
      },
      include: {
        tipo: { select: { id: true, nome: true, natureza: true, ativo: true } },
      },
      orderBy: { data: "desc" },
    });

    const criadas = [];
    let ignoradas = 0;

    for (const raiz of raizes) {
      if (!raiz.tipo.ativo) {
        ignoradas += 1;
        continue;
      }
      const serieIds = { OR: [{ id: raiz.id }, { origemId: raiz.id }] };
      const jaExiste = await this.prisma.financeiroRecebimento.findFirst({
        where: {
          tenantId,
          competencia,
          ...serieIds,
        },
        select: { id: true },
      });
      if (jaExiste) {
        ignoradas += 1;
        continue;
      }

      const ultima = await this.prisma.financeiroRecebimento.findFirst({
        where: { tenantId, ...serieIds },
        orderBy: [{ competencia: "desc" }, { data: "desc" }],
      });
      const template = ultima ?? raiz;
      const day = Math.min(
        Number(isoDateOnly(template.data).slice(8, 10)) || 1,
        28,
      );
      const row = await this.prisma.financeiroRecebimento.create({
        data: {
          tenantId,
          tipoId: template.tipoId,
          descricao: template.descricao,
          valor: template.valor,
          data: dataFromCompetencia(competencia, day),
          competencia,
          recorrente: true,
          origemId: raiz.id,
          observacao: template.observacao,
          ativo: true,
        },
        include: {
          tipo: { select: { id: true, nome: true, natureza: true } },
        },
      });
      criadas.push(this.mapRecebimento(row));
    }

    return {
      competencia,
      criadas: criadas.length,
      ignoradas,
      recebimentos: criadas,
    };
  }

  // ─── Helpers ─────────────────────────────────────────────────

  private resolveTituloCategoriaCentro(
    tipo: FinanceiroTituloTipo | string,
    categoria?: string | null,
    centro?: string | null,
  ) {
    const cat = categoria?.trim() || "";
    const cen = centro?.trim() || "";
    if (tipo === FinanceiroTituloTipo.pagar) {
      const label = cen || cat;
      return { categoria: label, centro: label };
    }
    const label = cat || cen;
    return { categoria: label, centro: "" };
  }

  /** Títulos a pagar e saídas: só fixa ou variável. Receitas ficam sem natureza. */
  private resolveDespesaNatureza(
    isDespesa: boolean,
    natureza?: FinanceiroDespesaNatureza | null,
  ): FinanceiroDespesaNatureza | null {
    if (!isDespesa) return null;
    if (natureza === FinanceiroDespesaNatureza.fixa) {
      return FinanceiroDespesaNatureza.fixa;
    }
    return FinanceiroDespesaNatureza.variavel;
  }

  private async despesaNaturezaResolver(tenantId: string) {
    const tipos = await this.prisma.financeiroDespesaTipo.findMany({
      where: { tenantId, ativo: true },
      select: { nome: true, natureza: true },
    });
    const byCentro = new Map<string, FinanceiroDespesaNatureza | "ambiguous">();
    for (const tipo of tipos) {
      const key = tipo.nome.trim().toLowerCase();
      const atual = byCentro.get(key);
      if (!atual) byCentro.set(key, tipo.natureza);
      else if (atual !== tipo.natureza) byCentro.set(key, "ambiguous");
    }
    return (row: {
      centro: string;
      categoria: string;
      natureza: FinanceiroDespesaNatureza | null;
    }): FinanceiroDespesaNatureza | null => {
      if (row.natureza) return row.natureza;
      const key = (row.centro || row.categoria).trim().toLowerCase();
      const found = byCentro.get(key);
      return found && found !== "ambiguous" ? found : null;
    };
  }

  private classifyDespesaBucket(
    natureza: FinanceiroDespesaNatureza | null,
  ): "fixa" | "variavel" | "outros" {
    if (natureza === FinanceiroDespesaNatureza.fixa) return "fixa";
    if (
      natureza === FinanceiroDespesaNatureza.variavel ||
      natureza === FinanceiroDespesaNatureza.fixa_variavel
    ) {
      return "variavel";
    }
    return "outros";
  }

  /** Comissão (corretor, gerente, caixa, sócios) não é despesa. */
  private isMovimentoComissao(row: {
    descricao?: string;
    categoria: string;
    centro: string;
    titulo?: { comissaoId: string | null } | null;
  }) {
    if (row.titulo?.comissaoId) return true;
    const texto = `${row.categoria} ${row.centro} ${row.descricao ?? ""}`
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase();
    return texto.includes("comissao");
  }

  private async buildMesesResumo(tenantId: string, ano: number) {
    const resolvedNatureza = await this.despesaNaturezaResolver(tenantId);
    const inicioJanela = new Date(Date.UTC(ano, 0, 1) - BRASIL_UTC_OFFSET_MS);
    const fimJanela = new Date(Date.UTC(ano + 1, 0, 1) + BRASIL_UTC_OFFSET_MS);
    const [comissoesAberto, titulosAbertos, movimentos] = await Promise.all([
      this.prisma.financeiroTitulo.findMany({
        where: {
          tenantId,
          tipo: FinanceiroTituloTipo.receber,
          comissaoId: { not: null },
          status: {
            in: [
              FinanceiroTituloStatus.aberto,
              FinanceiroTituloStatus.atrasado,
            ],
          },
          vencimento: { gte: inicioJanela, lt: fimJanela },
        },
        select: { valor: true, vencimento: true },
      }),
      this.prisma.financeiroTitulo.findMany({
        where: {
          tenantId,
          status: {
            in: [
              FinanceiroTituloStatus.aberto,
              FinanceiroTituloStatus.atrasado,
            ],
          },
          vencimento: { gte: inicioJanela, lt: fimJanela },
        },
        select: {
          tipo: true,
          valor: true,
          vencimento: true,
          comissaoId: true,
          natureza: true,
        },
      }),
      this.prisma.financeiroMovimento.findMany({
        where: {
          tenantId,
          status: { not: FinanceiroTituloStatus.cancelado },
          data: { gte: inicioJanela, lt: fimJanela },
        },
        include: { titulo: { select: { comissaoId: true } } },
      }),
    ]);
    const somarPorMes = (
      items: { valor: number; vencimento?: Date; data?: Date }[],
      campo: "vencimento" | "data",
    ) => {
      const map = new Map<string, number>();
      for (const item of items) {
        const d = campo === "vencimento" ? item.vencimento : item.data;
        if (!d) continue;
        const key = isoDateOnly(d).slice(0, 7);
        if (!key.startsWith(`${ano}-`)) continue;
        map.set(key, (map.get(key) ?? 0) + item.valor);
      }
      return map;
    };
    const comissaoPorMes = somarPorMes(comissoesAberto, "vencimento");
    const aReceberPorMes = somarPorMes(
      titulosAbertos.filter(
        (t) => t.tipo === FinanceiroTituloTipo.receber && t.comissaoId == null,
      ),
      "vencimento",
    );
    const aPagarPorMes = somarPorMes(
      titulosAbertos.filter((t) => t.tipo === FinanceiroTituloTipo.pagar),
      "vencimento",
    );
    const movPorMes = new Map<string, typeof movimentos>();
    for (const row of movimentos) {
      const key = isoDateOnly(row.data).slice(0, 7);
      if (!key.startsWith(`${ano}-`)) continue;
      const list = movPorMes.get(key) ?? [];
      list.push(row);
      movPorMes.set(key, list);
    }

    return MESES_CURTOS.map((mes, m) => {
      const key = `${ano}-${String(m + 1).padStart(2, "0")}`;
      const rows = movPorMes.get(key) ?? [];
      const saidas = rows.filter(
        (r) =>
          r.tipo === FinanceiroMovimentoTipo.saida &&
          !this.isMovimentoComissao(r),
      );
      const pagarMes = titulosAbertos.filter(
        (t) =>
          t.tipo === FinanceiroTituloTipo.pagar &&
          isoDateOnly(t.vencimento).slice(0, 7) === key,
      );
      const somaPagar = (bucket: "fixa" | "variavel") =>
        pagarMes
          .filter((t) => this.classifyDespesaBucket(t.natureza) === bucket)
          .reduce((s, t) => s + t.valor, 0);
      const aReceberMes = aReceberPorMes.get(key) ?? 0;
      const aPagarMes = aPagarPorMes.get(key) ?? 0;
      return {
        mes,
        receitas:
          rows
            .filter((r) => r.tipo === FinanceiroMovimentoTipo.entrada)
            .reduce((s, r) => s + r.valor, 0) + aReceberMes,
        despesas: saidas.reduce((s, r) => s + r.valor, 0) + aPagarMes,
        variaveis:
          saidas
            .filter(
              (r) =>
                this.classifyDespesaBucket(resolvedNatureza(r)) === "variavel",
            )
            .reduce((s, r) => s + r.valor, 0) + somaPagar("variavel"),
        fixas:
          saidas
            .filter(
              (r) => this.classifyDespesaBucket(resolvedNatureza(r)) === "fixa",
            )
            .reduce((s, r) => s + r.valor, 0) + somaPagar("fixa"),
        comissoesAReceber: comissaoPorMes.get(key) ?? 0,
        aReceber: aReceberPorMes.get(key) ?? 0,
        aPagar: aPagarPorMes.get(key) ?? 0,
      };
    });
  }

  private async buildCentros(tenantId: string) {
    await this.ensureDefaultDespesaCategorias(tenantId);
    const competencia = competenciaAtualBrasil();
    const { gte, lt } = this.competenciaDateBounds(competencia);
    const tipos = await this.prisma.financeiroDespesaTipo.findMany({
      where: { tenantId, ativo: true },
      include: {
        despesas: {
          where: {
            ativo: true,
            OR: [{ competencia }, { competencia: "", data: { gte, lt } }],
          },
          select: { valor: true },
        },
      },
      orderBy: { nome: "asc" },
    });

    if (tipos.length > 0) {
      // Agrega por nome de categoria (soma naturezas do mesmo centro).
      const byName = new Map<
        string,
        {
          centro: string;
          natureza: FinanceiroDespesaNatureza | null;
          orcado: number;
          realizado: number;
        }
      >();
      for (const t of tipos) {
        const realizado = t.despesas.reduce((s, d) => s + d.valor, 0);
        const cur = byName.get(t.nome);
        if (cur) {
          cur.orcado += t.orcadoMensal;
          cur.realizado += realizado;
          if (cur.natureza !== t.natureza) cur.natureza = null;
        } else {
          byName.set(t.nome, {
            centro: t.nome,
            natureza: t.natureza,
            orcado: t.orcadoMensal,
            realizado,
          });
        }
      }
      return [...byName.values()]
        .map((c) => ({
          ...c,
          percentual: c.orcado
            ? (c.realizado / c.orcado) * 100
            : c.realizado > 0
              ? 100
              : 0,
        }))
        .filter((c) => c.realizado > 0 || c.orcado > 0)
        .sort((a, b) => b.realizado - a.realizado);
    }

    const rows = await this.prisma.financeiroMovimento.findMany({
      where: {
        tenantId,
        tipo: FinanceiroMovimentoTipo.saida,
        status: { not: FinanceiroTituloStatus.cancelado },
        data: { gte, lt },
      },
    });
    const map = new Map<string, number>();
    for (const r of rows) {
      const key = r.centro || "Sem centro";
      map.set(key, (map.get(key) ?? 0) + r.valor);
    }
    return [...map.entries()]
      .map(([centro, realizado]) => ({
        centro,
        natureza: null as string | null,
        orcado: realizado,
        realizado,
        percentual: 100,
      }))
      .sort((a, b) => b.realizado - a.realizado);
  }

  private competenciaDateBounds(competencia: string) {
    const [ys, ms] = competencia.split("-").map(Number);
    const gte = new Date(Date.UTC(ys, ms - 1, 1) + BRASIL_UTC_OFFSET_MS);
    const lt = new Date(Date.UTC(ys, ms, 1) + BRASIL_UTC_OFFSET_MS);
    return { gte, lt };
  }

  private periodoDateBounds(periodo: "mes" | "trimestre" | "ano" | "tudo") {
    if (periodo === "tudo") return {} as { gte?: Date; lt?: Date };
    const today = todayIsoBrasil();
    const y = Number(today.slice(0, 4));
    const m = Number(today.slice(5, 7));
    if (periodo === "mes") {
      return {
        gte: new Date(Date.UTC(y, m - 1, 1) + BRASIL_UTC_OFFSET_MS),
        lt: new Date(Date.UTC(y, m, 1) + BRASIL_UTC_OFFSET_MS),
      };
    }
    if (periodo === "trimestre") {
      const qStart = Math.floor((m - 1) / 3) * 3;
      return {
        gte: new Date(Date.UTC(y, qStart, 1) + BRASIL_UTC_OFFSET_MS),
        lt: new Date(Date.UTC(y, qStart + 3, 1) + BRASIL_UTC_OFFSET_MS),
      };
    }
    return {
      gte: new Date(Date.UTC(y, 0, 1) + BRASIL_UTC_OFFSET_MS),
      lt: new Date(Date.UTC(y + 1, 0, 1) + BRASIL_UTC_OFFSET_MS),
    };
  }

  private async ensureDefaultCategorias(tenantId: string) {
    const count = await this.prisma.financeiroCategoria.count({
      where: { tenantId },
    });
    if (count > 0) return;
    await this.prisma.financeiroCategoria.createMany({
      data: [
        ...DEFAULT_CATEGORIAS_ENTRADA.map((nome) => ({
          tenantId,
          nome,
          tipo: FinanceiroMovimentoTipo.entrada,
          ativo: true,
        })),
        ...DEFAULT_CATEGORIAS_SAIDA.map((nome) => ({
          tenantId,
          nome,
          tipo: FinanceiroMovimentoTipo.saida,
          ativo: true,
        })),
      ],
      skipDuplicates: true,
    });
  }

  private async findCategoriaOrFail(id: string, requester: AuthenticatedUser) {
    const tenantId = resolveFinanceiroTenantId(requester);
    const row = await this.prisma.financeiroCategoria.findFirst({
      where: { id, tenantId },
    });
    if (!row) throw new NotFoundException("Categoria não encontrada.");
    return row;
  }

  private async ensureDefaultDespesaCategorias(tenantId: string) {
    const count = await this.prisma.financeiroDespesaTipo.count({
      where: { tenantId },
    });
    if (count === 0) {
      const naturezas: FinanceiroDespesaNatureza[] = [
        FinanceiroDespesaNatureza.fixa,
        FinanceiroDespesaNatureza.fixa_variavel,
        FinanceiroDespesaNatureza.variavel,
      ];
      await this.prisma.financeiroDespesaTipo.createMany({
        data: naturezas.flatMap((natureza) =>
          DEFAULT_DESPESA_CATEGORIAS.map((nome) => ({
            tenantId,
            nome,
            natureza,
            orcadoMensal: 0,
            ativo: true,
          })),
        ),
        skipDuplicates: true,
      });
    }
  }

  private async ensureDefaultRecebimentoCategorias(tenantId: string) {
    const count = await this.prisma.financeiroRecebimentoTipo.count({
      where: { tenantId },
    });
    if (count === 0) {
      await this.prisma.financeiroRecebimentoTipo.createMany({
        data: DEFAULT_CATEGORIAS_ENTRADA.map((nome) => ({
          tenantId,
          nome,
          natureza: FinanceiroDespesaNatureza.variavel,
          orcadoMensal: 0,
          ativo: true,
        })),
        skipDuplicates: true,
      });
    }

    // Nomes órfãos de títulos a receber → tipos de recebimento.
    const titulos = await this.prisma.financeiroTitulo.findMany({
      where: {
        tenantId,
        tipo: FinanceiroTituloTipo.receber,
        categoria: { not: "" },
      },
      select: { categoria: true },
      distinct: ["categoria"],
    });
    const nomes = titulos.map((t) => t.categoria.trim()).filter(Boolean);
    if (nomes.length === 0) return;
    await this.prisma.financeiroRecebimentoTipo.createMany({
      data: nomes.map((nome) => ({
        tenantId,
        nome,
        natureza: FinanceiroDespesaNatureza.variavel,
        orcadoMensal: 0,
        ativo: true,
      })),
      skipDuplicates: true,
    });
  }

  /**
   * Remove/desativa tipos de receita legados do Centro de despesas.
   */
  private async cleanupReceitaTiposFromDespesas(tenantId: string) {
    const legacyReceita = new Set(
      DEFAULT_CATEGORIAS_ENTRADA.map((n) => n.trim().toLowerCase()),
    );
    const rows = await this.prisma.financeiroDespesaTipo.findMany({
      where: { tenantId },
      include: { _count: { select: { despesas: true } } },
    });
    for (const row of rows) {
      if (!legacyReceita.has(row.nome.trim().toLowerCase())) continue;
      if (row._count.despesas === 0) {
        await this.prisma.financeiroDespesaTipo.delete({
          where: { id: row.id },
        });
      } else if (row.ativo) {
        await this.prisma.financeiroDespesaTipo.update({
          where: { id: row.id },
          data: { ativo: false },
        });
      }
    }
  }

  /**
   * Unifica rótulos:
   * - pagar/saída: categoria = centro (centro de custo)
   * - receber/entrada: categoria preenchida, centro vazio
   * Órfãos de saída → despesa-tipos; órfãos de entrada → recebimento-tipos.
   */
  private async unifyCentroIntoCategoria(tenantId: string) {
    const [titulos, movimentos] = await Promise.all([
      this.prisma.financeiroTitulo.findMany({
        where: {
          tenantId,
          OR: [{ centro: { not: "" } }, { categoria: { not: "" } }],
        },
        select: { id: true, tipo: true, categoria: true, centro: true },
      }),
      this.prisma.financeiroMovimento.findMany({
        where: {
          tenantId,
          OR: [{ centro: { not: "" } }, { categoria: { not: "" } }],
        },
        select: { id: true, tipo: true, categoria: true, centro: true },
      }),
    ]);

    const nomesDespesa = new Set<string>();
    const nomesRecebimento = new Set<string>();
    const tituloUpdates: { id: string; categoria: string; centro: string }[] =
      [];
    for (const t of titulos) {
      const resolved = this.resolveTituloCategoriaCentro(
        t.tipo,
        t.categoria,
        t.centro,
      );
      if (!resolved.categoria && !resolved.centro) continue;
      if (t.tipo === FinanceiroTituloTipo.pagar) {
        if (resolved.centro) nomesDespesa.add(resolved.centro);
      } else if (resolved.categoria) {
        nomesRecebimento.add(resolved.categoria);
      }
      if (t.categoria !== resolved.categoria || t.centro !== resolved.centro) {
        tituloUpdates.push({
          id: t.id,
          categoria: resolved.categoria,
          centro: resolved.centro,
        });
      }
    }

    const movUpdates: { id: string; categoria: string; centro: string }[] = [];
    for (const m of movimentos) {
      const cat = m.categoria?.trim() || "";
      const cen = m.centro?.trim() || "";
      const isSaida = m.tipo === FinanceiroMovimentoTipo.saida;
      const resolved = isSaida
        ? { categoria: cen || cat, centro: cen || cat }
        : { categoria: cat || cen, centro: "" };
      if (!resolved.categoria && !resolved.centro) continue;
      if (isSaida) {
        if (resolved.centro) nomesDespesa.add(resolved.centro);
      } else if (resolved.categoria) {
        nomesRecebimento.add(resolved.categoria);
      }
      if (cat !== resolved.categoria || cen !== resolved.centro) {
        movUpdates.push({
          id: m.id,
          categoria: resolved.categoria,
          centro: resolved.centro,
        });
      }
    }

    if (tituloUpdates.length || movUpdates.length) {
      await this.prisma.$transaction([
        ...tituloUpdates.map((u) =>
          this.prisma.financeiroTitulo.update({
            where: { id: u.id },
            data: { categoria: u.categoria, centro: u.centro },
          }),
        ),
        ...movUpdates.map((u) =>
          this.prisma.financeiroMovimento.update({
            where: { id: u.id },
            data: { categoria: u.categoria, centro: u.centro },
          }),
        ),
      ]);
    }

    if (nomesDespesa.size > 0) {
      await this.prisma.financeiroDespesaTipo.createMany({
        data: [...nomesDespesa].map((nome) => ({
          tenantId,
          nome,
          natureza: FinanceiroDespesaNatureza.variavel,
          orcadoMensal: 0,
          ativo: true,
        })),
        skipDuplicates: true,
      });
    }
    if (nomesRecebimento.size > 0) {
      await this.prisma.financeiroRecebimentoTipo.createMany({
        data: [...nomesRecebimento].map((nome) => ({
          tenantId,
          nome,
          natureza: FinanceiroDespesaNatureza.variavel,
          orcadoMensal: 0,
          ativo: true,
        })),
        skipDuplicates: true,
      });
    }
  }

  private async findMovimentoOrFail(id: string, requester: AuthenticatedUser) {
    const tenantId = resolveFinanceiroTenantId(requester);
    const row = await this.prisma.financeiroMovimento.findFirst({
      where: { id, tenantId },
    });
    if (!row) throw new NotFoundException("Movimento não encontrado.");
    return row;
  }

  private async findTituloOrFail(id: string, requester: AuthenticatedUser) {
    const tenantId = resolveFinanceiroTenantId(requester);
    const row = await this.prisma.financeiroTitulo.findFirst({
      where: { id, tenantId },
    });
    if (!row) throw new NotFoundException("Título não encontrado.");
    return row;
  }

  private async collectFluxoEventos(
    tenantId: string,
    from: string,
    to: string,
  ): Promise<FluxoEvento[]> {
    await this.extendIndeterminateRecurrences(tenantId).catch(() => undefined);
    await this.syncTitulosAtrasados(tenantId).catch(() => undefined);
    const fromDate = parseDayStart(from);
    const toExclusive = parseDayEnd(to);

    const [movimentos, titulos] = await Promise.all([
      this.prisma.financeiroMovimento.findMany({
        where: {
          tenantId,
          status: { not: FinanceiroTituloStatus.cancelado },
          data: { gte: fromDate, lt: toExclusive },
        },
        include: {
          titulo: { select: { comissaoId: true, tipo: true } },
        },
      }),
      this.prisma.financeiroTitulo.findMany({
        where: {
          tenantId,
          status: {
            in: [
              FinanceiroTituloStatus.aberto,
              FinanceiroTituloStatus.atrasado,
            ],
          },
          vencimento: { gte: fromDate, lt: toExclusive },
          // Contas a pagar de comissão ficam só no módulo Comissão.
          NOT: {
            AND: [
              { comissaoId: { not: null } },
              { tipo: FinanceiroTituloTipo.pagar },
            ],
          },
        },
      }),
    ]);

    const eventos: FluxoEvento[] = [];

    for (const m of movimentos) {
      if (
        m.titulo?.comissaoId &&
        m.titulo.tipo === FinanceiroTituloTipo.pagar
      ) {
        continue;
      }
      const natureza = "realizado";
      eventos.push({
        data: isoDateOnly(m.data),
        tipo: m.tipo === FinanceiroMovimentoTipo.entrada ? "entrada" : "saida",
        valor: m.valor,
        natureza,
        origem: "movimento",
        id: m.id,
        descricao: m.descricao,
        parceiro: m.parceiroNome,
        categoria: m.categoria,
        centro: m.centro,
        status: m.status,
      });
    }

    for (const t of titulos) {
      eventos.push({
        data: isoDateOnly(t.vencimento),
        tipo: t.tipo === FinanceiroTituloTipo.receber ? "entrada" : "saida",
        valor: t.valor,
        natureza: "previsto",
        origem: "titulo",
        id: t.id,
        descricao: t.parcela ? `${t.descricao} (${t.parcela})` : t.descricao,
        parceiro: t.parceiroNome,
        categoria: t.categoria,
        centro: t.centro,
        status: t.status,
        contrato: Boolean(
          t.platformContratoId || t.platformFornecedorContratoId,
        ),
      });
    }

    return eventos;
  }

  private bucketMetaForDate(
    iso: string,
    granularidade: FluxoGranularidade,
  ): { chave: string; inicio: string; fim: string; label: string } {
    if (granularidade === "dia") {
      const [y, m, d] = iso.split("-").map(Number);
      const label = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(
        "pt-BR",
        {
          timeZone: "UTC",
          day: "2-digit",
          month: "2-digit",
        },
      );
      return { chave: iso, inicio: iso, fim: iso, label };
    }
    if (granularidade === "semana") {
      const w = isoWeekKey(iso);
      return {
        ...w,
        label: `${w.inicio.slice(8)}/${w.inicio.slice(5, 7)} – ${w.fim.slice(8)}/${w.fim.slice(5, 7)}`,
      };
    }
    if (granularidade === "mes") {
      const inicio = startOfMonthIso(iso);
      const fim = endOfMonthIso(iso);
      const m = Number(iso.slice(5, 7)) - 1;
      const y = iso.slice(0, 4);
      return {
        chave: iso.slice(0, 7),
        inicio,
        fim,
        label: `${MESES_CURTOS[m]}/${y}`,
      };
    }
    const q = quarterKey(iso);
    return {
      ...q,
      label: q.chave.replace("-", " "),
    };
  }

  private buildFluxoBuckets(
    from: string,
    to: string,
    granularidade: FluxoGranularidade,
  ) {
    const seen = new Set<string>();
    const buckets: {
      chave: string;
      label: string;
      inicio: string;
      fim: string;
    }[] = [];

    let cursor = from;
    while (cursor <= to) {
      const meta = this.bucketMetaForDate(cursor, granularidade);
      if (!seen.has(meta.chave)) {
        seen.add(meta.chave);
        buckets.push({
          chave: meta.chave,
          label: meta.label,
          inicio: meta.inicio,
          fim: meta.fim,
        });
      }
      if (granularidade === "dia") {
        cursor = addDaysIso(cursor, 1);
      } else if (granularidade === "semana") {
        cursor = addDaysIso(meta.fim, 1);
      } else if (granularidade === "mes") {
        const [y, m] = meta.inicio.split("-").map(Number);
        cursor = `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}-01`;
      } else {
        cursor = addDaysIso(meta.fim, 1);
      }
      if (buckets.length > 400) break;
    }
    return buckets;
  }

  private async findParceiroOrFail(id: string, requester: AuthenticatedUser) {
    const tenantId = resolveFinanceiroTenantId(requester);
    const row = await this.prisma.financeiroParceiro.findFirst({
      where: { id, tenantId },
    });
    if (!row) throw new NotFoundException("Parceiro não encontrado.");
    return row;
  }

  private async findDespesaTipoOrFail(
    id: string,
    requester: AuthenticatedUser,
  ) {
    const tenantId = resolveFinanceiroTenantId(requester);
    const row = await this.prisma.financeiroDespesaTipo.findFirst({
      where: { id, tenantId },
    });
    if (!row) throw new NotFoundException("Tipo de despesa não encontrado.");
    return row;
  }

  private async findDespesaOrFail(id: string, requester: AuthenticatedUser) {
    const tenantId = resolveFinanceiroTenantId(requester);
    const row = await this.prisma.financeiroDespesa.findFirst({
      where: { id, tenantId },
      include: {
        tipo: { select: { id: true, nome: true, natureza: true, ativo: true } },
      },
    });
    if (!row) throw new NotFoundException("Despesa não encontrada.");
    return row;
  }

  private async findRecebimentoTipoOrFail(
    id: string,
    requester: AuthenticatedUser,
  ) {
    const tenantId = resolveFinanceiroTenantId(requester);
    const row = await this.prisma.financeiroRecebimentoTipo.findFirst({
      where: { id, tenantId },
    });
    if (!row) {
      throw new NotFoundException("Tipo de recebimento não encontrado.");
    }
    return row;
  }

  private async findRecebimentoOrFail(
    id: string,
    requester: AuthenticatedUser,
  ) {
    const tenantId = resolveFinanceiroTenantId(requester);
    const row = await this.prisma.financeiroRecebimento.findFirst({
      where: { id, tenantId },
      include: {
        tipo: { select: { id: true, nome: true, natureza: true, ativo: true } },
      },
    });
    if (!row) throw new NotFoundException("Recebimento não encontrado.");
    return row;
  }

  private async resolveParceiroNome(
    tenantId: string,
    parceiroId?: string,
    fallback?: string,
  ) {
    if (parceiroId) {
      const p = await this.prisma.financeiroParceiro.findFirst({
        where: { id: parceiroId, tenantId },
        select: { nome: true },
      });
      if (!p) throw new NotFoundException("Parceiro não encontrado.");
      return p.nome;
    }
    return fallback?.trim() || "";
  }

  /**
   * Saldo aberto = soma dos lançamentos em aberto/atrasado do parceiro.
   * Entrada soma (+); saída subtrai (−). Pago/cancelado não entra.
   */
  private sumSaldoPorParceiro(
    movimentos: {
      parceiroId: string | null;
      tipo: FinanceiroMovimentoTipo | string;
      valor: number;
    }[],
  ) {
    const map = new Map<string, number>();
    for (const m of movimentos) {
      if (!m.parceiroId) continue;
      const cur = map.get(m.parceiroId) ?? 0;
      map.set(
        m.parceiroId,
        m.tipo === FinanceiroMovimentoTipo.entrada
          ? cur + m.valor
          : cur - m.valor,
      );
    }
    return map;
  }

  private async recalcSaldoParceiro(
    tenantId: string,
    parceiroId: string | null | undefined,
  ) {
    if (!parceiroId) return;

    const movimentos = await this.prisma.financeiroMovimento.findMany({
      where: {
        tenantId,
        parceiroId,
        status: {
          in: [FinanceiroTituloStatus.aberto, FinanceiroTituloStatus.atrasado],
        },
      },
      select: { tipo: true, valor: true },
    });

    const saldoAberto = movimentos.reduce((acc, m) => {
      return m.tipo === FinanceiroMovimentoTipo.entrada
        ? acc + m.valor
        : acc - m.valor;
    }, 0);

    await this.prisma.financeiroParceiro.updateMany({
      where: { id: parceiroId, tenantId },
      data: { saldoAberto },
    });
  }

  private mapCategoria(row: {
    id: string;
    nome: string;
    tipo: FinanceiroMovimentoTipo;
    ativo: boolean;
    createdAt: Date;
  }) {
    return {
      id: row.id,
      nome: row.nome,
      tipo: row.tipo,
      ativo: row.ativo,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private mapParceiro(row: {
    id: string;
    nome: string;
    documento: string;
    tipo: string;
    email: string | null;
    telefone: string | null;
    cidade: string | null;
    imobiliaria?: string | null;
    saldoAberto: number;
    ativo: boolean;
  }) {
    return {
      id: row.id,
      nome: row.nome,
      documento: row.documento,
      tipo: row.tipo,
      email: row.email ?? "",
      telefone: row.telefone ?? "",
      cidade: row.cidade ?? "",
      imobiliaria: row.imobiliaria ?? "",
      saldoAberto: row.saldoAberto,
      ativo: row.ativo,
    };
  }

  private mapDespesaTipo(row: {
    id: string;
    nome: string;
    natureza: FinanceiroDespesaNatureza;
    orcadoMensal: number;
    ativo: boolean;
    createdAt: Date;
    _count?: { despesas: number };
    despesas?: { valor: number }[];
  }) {
    const realizado = (row.despesas ?? []).reduce((s, d) => s + d.valor, 0);
    return {
      id: row.id,
      nome: row.nome,
      natureza: row.natureza,
      orcadoMensal: row.orcadoMensal,
      realizado,
      qtdDespesas: row._count?.despesas ?? row.despesas?.length ?? 0,
      ativo: row.ativo,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private mapDespesa(row: {
    id: string;
    tipoId: string;
    descricao: string;
    valor: number;
    data: Date;
    competencia?: string | null;
    recorrente?: boolean;
    origemId?: string | null;
    observacao: string;
    ativo: boolean;
    createdAt: Date;
    tipo: { id: string; nome: string; natureza: FinanceiroDespesaNatureza };
  }) {
    return {
      id: row.id,
      tipoId: row.tipoId,
      tipoNome: row.tipo.nome,
      natureza: row.tipo.natureza,
      descricao: row.descricao,
      valor: row.valor,
      data: isoDateOnly(row.data),
      competencia:
        row.competencia?.trim() ||
        competenciaFromIsoDate(isoDateOnly(row.data)),
      recorrente: row.recorrente ?? false,
      origemId: row.origemId ?? null,
      observacao: row.observacao,
      ativo: row.ativo,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private mapRecebimentoTipo(row: {
    id: string;
    nome: string;
    natureza: FinanceiroDespesaNatureza;
    orcadoMensal: number;
    ativo: boolean;
    createdAt: Date;
    _count?: { recebimentos: number };
    recebimentos?: { valor: number }[];
  }) {
    const realizado = (row.recebimentos ?? []).reduce((s, d) => s + d.valor, 0);
    return {
      id: row.id,
      nome: row.nome,
      natureza: row.natureza,
      orcadoMensal: row.orcadoMensal,
      realizado,
      qtdDespesas: row._count?.recebimentos ?? row.recebimentos?.length ?? 0,
      qtdRecebimentos:
        row._count?.recebimentos ?? row.recebimentos?.length ?? 0,
      ativo: row.ativo,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private mapRecebimento(row: {
    id: string;
    tipoId: string;
    descricao: string;
    valor: number;
    data: Date;
    competencia?: string | null;
    recorrente?: boolean;
    origemId?: string | null;
    observacao: string;
    ativo: boolean;
    createdAt: Date;
    tipo: { id: string; nome: string; natureza: FinanceiroDespesaNatureza };
  }) {
    return {
      id: row.id,
      tipoId: row.tipoId,
      tipoNome: row.tipo.nome,
      natureza: row.tipo.natureza,
      descricao: row.descricao,
      valor: row.valor,
      data: isoDateOnly(row.data),
      competencia:
        row.competencia?.trim() ||
        competenciaFromIsoDate(isoDateOnly(row.data)),
      recorrente: row.recorrente ?? false,
      origemId: row.origemId ?? null,
      observacao: row.observacao,
      ativo: row.ativo,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private mapMovimento(row: {
    id: string;
    data: Date;
    descricao: string;
    parceiroId: string | null;
    parceiroNome: string;
    categoria: string;
    centro: string;
    tipo: string;
    valor: number;
    status: string;
    formaPagamento: string;
    tituloId?: string | null;
    natureza?: FinanceiroDespesaNatureza | null;
  }) {
    return {
      id: row.id,
      data: isoDateOnly(row.data),
      descricao: row.descricao,
      parceiroId: row.parceiroId,
      parceiro: row.parceiroNome,
      categoria: row.categoria,
      centro: row.centro,
      tipo: row.tipo,
      valor: row.valor,
      status: row.status,
      formaPagamento: row.formaPagamento,
      tituloId: row.tituloId ?? null,
      natureza: row.natureza ?? null,
    };
  }

  private mapTitulo(row: {
    id: string;
    tipo: string;
    descricao: string;
    parceiroId: string | null;
    parceiroNome: string;
    categoria: string;
    centro: string;
    vencimento: Date;
    dataPagamento?: Date | null;
    valor: number;
    status: string;
    parcela: string;
    grupoParcelasId?: string | null;
    recorrenciaIndeterminada?: boolean;
    platformContratoId?: string | null;
    platformFornecedorContratoId?: string | null;
    comissaoId?: string | null;
    comissaoPapel?: string | null;
    natureza?: FinanceiroDespesaNatureza | null;
    movimento?: { formaPagamento: string } | null;
  }) {
    const status = statusAbertoPorVencimento(row.status, row.vencimento);
    const atraso =
      status === FinanceiroTituloStatus.atrasado
        ? calcularEncargosAtraso(
            row.valor,
            isoDateOnly(row.vencimento),
            todayIsoBrasil(),
          )
        : calcularEncargosAtraso(
            row.valor,
            isoDateOnly(row.vencimento),
            isoDateOnly(row.vencimento),
          );
    return {
      id: row.id,
      tipo: row.tipo,
      descricao: row.descricao,
      parceiroId: row.parceiroId,
      parceiro: row.parceiroNome,
      categoria: row.categoria,
      centro: row.centro,
      vencimento: isoDateOnly(row.vencimento),
      dataPagamento: row.dataPagamento ? isoDateOnly(row.dataPagamento) : null,
      valor: row.valor,
      status,
      diasAtraso: atraso.diasAtraso,
      multa: atraso.multa,
      juros: atraso.juros,
      valorAtraso: atraso.valorAtraso,
      valorAtualizado: atraso.valorAtualizado,
      parcela: row.parcela,
      grupoParcelasId: row.grupoParcelasId ?? null,
      recorrenciaIndeterminada: row.recorrenciaIndeterminada ?? false,
      platformContratoId:
        row.platformContratoId ?? row.platformFornecedorContratoId ?? null,
      comissaoId: row.comissaoId ?? null,
      comissaoPapel: row.comissaoPapel ?? null,
      natureza: row.natureza ?? null,
      formaPagamento: row.movimento?.formaPagamento || "",
    };
  }

  private async listTitulosDaComissao(comissaoId: string, tenantId: string) {
    const rows = await this.prisma.financeiroTitulo.findMany({
      where: { tenantId, comissaoId },
      include: { movimento: { select: { formaPagamento: true } } },
      orderBy: { vencimento: "asc" },
    });
    return rows.map((row) => this.mapTitulo(row));
  }

  private mapComissao(
    row: Prisma.FinanceiroComissaoGetPayload<Record<string, never>> & {
      parcelas?: Array<{
        numero: number;
        percentual: Prisma.Decimal | number;
        valor: Prisma.Decimal | number;
        percentualImobiliaria?: Prisma.Decimal | number;
        percentualIss?: Prisma.Decimal | number;
        percentualTributos?: Prisma.Decimal | number;
        percentualCorretor?: Prisma.Decimal | number;
        percentualGerente?: Prisma.Decimal | number;
        percentualCaixa?: Prisma.Decimal | number;
        percentualSocios?: Prisma.Decimal | number;
        valorCaixa?: Prisma.Decimal | number;
        valorSocios?: Prisma.Decimal | number;
        vencimento?: Date | string | null;
        semPrevisao?: boolean | null;
      }>;
      titulos?: Array<{
        id: string;
        tipo: FinanceiroTituloTipo | string;
        parcela: string | null;
        status: FinanceiroTituloStatus | string;
        valor: number | Prisma.Decimal;
        vencimento: Date | string;
        dataPagamento: Date | string | null;
        comissaoPapel: string | null;
      }>;
      documentacao?: {
        construtora?: { nome: string } | null;
        participantes?: Array<{
          userId: string;
          papel: string;
          percentualVgv: Prisma.Decimal | number;
          user?: { name: string } | null;
        }>;
      } | null;
      notaFiscal?: { construtora?: string | null } | null;
      fatias?: Array<{
        userId: string;
        papel: string;
        percentual: Prisma.Decimal | number;
        valor: Prisma.Decimal | number;
        user?: { id: string; name: string } | null;
      }>;
    },
    requester: AuthenticatedUser,
  ) {
    const titulosResumo = (row.titulos ?? []).map((titulo) => ({
      tipo: String(titulo.tipo),
      parcela: titulo.parcela ?? "",
      status: String(titulo.status),
      dataPagamento: titulo.dataPagamento
        ? isoDateOnly(
            titulo.dataPagamento instanceof Date
              ? titulo.dataPagamento
              : new Date(titulo.dataPagamento),
          )
        : null,
    }));
    const hoje = todayIsoBrasil();
    const baseVencimento = row.dataPrevistaRecebimento
      ? isoDateOnly(row.dataPrevistaRecebimento)
      : isoDateOnly(row.dataVenda);
    const parcelasSalvas = (row.parcelas ?? []).map((parcela, index) => {
      const vencimentoSalvo =
        "vencimento" in parcela && parcela.vencimento
          ? isoDateOnly(
              parcela.vencimento instanceof Date
                ? parcela.vencimento
                : new Date(parcela.vencimento),
            )
          : null;
      const semPrevisao =
        Boolean("semPrevisao" in parcela && parcela.semPrevisao) ||
        (!vencimentoSalvo && !row.dataPrevistaRecebimento);
      const vencimento = semPrevisao
        ? null
        : (vencimentoSalvo ?? vencimentoPadraoParcela(baseVencimento, index));
      const pagamento = statusDaParcelaComissao(
        titulosResumo,
        parcela.numero,
        Math.max(1, row.parcelas?.length ?? 1),
        hoje,
        vencimento,
      );
      return {
        numero: parcela.numero,
        percentual: Number(parcela.percentual),
        valor: Number(parcela.valor),
        percentualImobiliaria: Number(
          "percentualImobiliaria" in parcela
            ? parcela.percentualImobiliaria
            : 0,
        ),
        percentualIss: Number(
          "percentualIss" in parcela ? parcela.percentualIss : 0,
        ),
        percentualTributos: Number(
          "percentualTributos" in parcela ? parcela.percentualTributos : 0,
        ),
        percentualCorretor: Number(
          "percentualCorretor" in parcela ? parcela.percentualCorretor : 0,
        ),
        percentualGerente: Number(
          "percentualGerente" in parcela ? parcela.percentualGerente : 0,
        ),
        percentualCaixa: Number(
          "percentualCaixa" in parcela ? parcela.percentualCaixa : 0,
        ),
        percentualSocios: Number(
          "percentualSocios" in parcela ? parcela.percentualSocios : 0,
        ),
        valorCaixa: Number("valorCaixa" in parcela ? parcela.valorCaixa : 0),
        valorSocios: Number("valorSocios" in parcela ? parcela.valorSocios : 0),
        vencimento,
        semPrevisao,
        status: pagamento.status,
        dataPagamento: pagamento.dataPagamento,
      };
    });
    const parcelas =
      parcelasSalvas.length > 0
        ? parcelasSalvas
        : [
            {
              numero: 1,
              percentual: 100,
              valor: Number(row.comissaoBruta),
              percentualImobiliaria: Number(row.percentualImobiliaria),
              percentualIss: Number(row.percentualIss ?? 0),
              percentualTributos: Number(row.percentualTributos),
              percentualCorretor: Number(row.percentualCorretor),
              percentualGerente: Number(row.percentualGerente),
              percentualCaixa: Number(row.percentualCaixa),
              percentualSocios: Number(row.percentualSocios),
              valorCaixa: Number(row.valorCaixa),
              valorSocios: Number(row.valorSocios),
              vencimento: row.dataPrevistaRecebimento
                ? vencimentoPadraoParcela(baseVencimento, 0)
                : null,
              semPrevisao: !row.dataPrevistaRecebimento,
              status: statusDaParcelaComissao(
                titulosResumo,
                1,
                1,
                hoje,
                vencimentoPadraoParcela(baseVencimento, 0),
              ).status,
              dataPagamento: statusDaParcelaComissao(
                titulosResumo,
                1,
                1,
                hoje,
                vencimentoPadraoParcela(baseVencimento, 0),
              ).dataPagamento,
            },
          ];
    const {
      parcelas: _parcelas,
      titulos: _titulos,
      documentacao: _documentacao,
      notaFiscal: _notaFiscal,
      fatias: _fatias,
      ...comissao
    } = row;
    const result = {
      ...comissao,
      fatias: (row.fatias ?? []).map((fatia) => ({
        userId: fatia.userId,
        papel: fatia.papel,
        percentual: Number(fatia.percentual),
        valor: Number(fatia.valor),
        nome: fatia.user?.name ?? "",
      })),
      participantesVenda: (row.documentacao?.participantes ?? []).map((item) => ({
        userId: item.userId,
        papel: item.papel === "gerente" ? "gerente" : "corretor",
        percentualVgv: Number(item.percentualVgv),
        nome: item.user?.name ?? "",
      })),
      construtora:
        row.documentacao?.construtora?.nome?.trim() ||
        row.notaFiscal?.construtora?.trim() ||
        "",
      dataVenda: isoDateOnly(row.dataVenda),
      dataPrevistaRecebimento: row.dataPrevistaRecebimento
        ? isoDateOnly(row.dataPrevistaRecebimento)
        : null,
      vgv: Number(row.vgv),
      percentualImobiliaria: Number(row.percentualImobiliaria),
      comissaoBruta: Number(row.comissaoBruta),
      quantidadeParcelas: parcelas.length,
      parcelas,
      percentualIss: Number(row.percentualIss ?? 0),
      valorIss: Number(row.valorIss ?? 0),
      percentualTributos: Number(row.percentualTributos),
      valorTributos: Number(row.valorTributos),
      comissaoLiquida: Number(row.comissaoLiquida),
      percentualCorretor: Number(row.percentualCorretor),
      valorCorretor: Number(row.valorCorretor),
      percentualGerente: Number(row.percentualGerente),
      valorGerente: Number(row.valorGerente),
      percentualCaixa: Number(row.percentualCaixa),
      valorCaixa: Number(row.valorCaixa),
      percentualSocios: Number(row.percentualSocios),
      valorSocios: Number(row.valorSocios),
      valorPremiacao: Number(row.valorPremiacao),
      percentualPremiacaoCorretor: Number(row.percentualPremiacaoCorretor),
      valorPremiacaoCorretor: Number(row.valorPremiacaoCorretor),
      percentualPremiacaoImposto: Number(row.percentualPremiacaoImposto),
      valorPremiacaoImposto: Number(row.valorPremiacaoImposto),
      percentualPremiacaoImobiliaria: Number(
        row.percentualPremiacaoImobiliaria,
      ),
      valorPremiacaoImobiliaria: Number(row.valorPremiacaoImobiliaria),
      percentualPremiacaoGerente: Number(row.percentualPremiacaoGerente),
      valorPremiacaoGerente: Number(row.valorPremiacaoGerente),
      valorPremiacaoRestante: Number(row.valorPremiacaoRestante),
      pagamentos: (row.titulos ?? [])
        .filter(
          (titulo) =>
            String(titulo.tipo) === FinanceiroTituloTipo.pagar &&
            [
              "corretor",
              "gerente",
              "iss",
              "tributos",
              "premiacao_corretor",
              "premiacao_imposto",
              "premiacao_gerente",
            ].includes(papelComissaoBase(titulo.comissaoPapel)),
        )
        .map((titulo) => ({
          id: titulo.id,
          papel: titulo.comissaoPapel,
          valor: Number(titulo.valor),
          status: String(titulo.status),
          vencimento: isoDateOnly(
            titulo.vencimento instanceof Date
              ? titulo.vencimento
              : new Date(titulo.vencimento),
          ),
          dataPagamento: titulo.dataPagamento
            ? isoDateOnly(
                titulo.dataPagamento instanceof Date
                  ? titulo.dataPagamento
                  : new Date(titulo.dataPagamento),
              )
            : null,
        })),
    };
    if (isCorretorLike(requester.role) && !this.veVendasGerais(requester)) {
      const {
        percentualImobiliaria: _percentualImobiliaria,
        comissaoBruta: _comissaoBruta,
        percentualIss: _percentualIss,
        valorIss: _valorIss,
        percentualTributos: _percentualTributos,
        valorTributos: _valorTributos,
        comissaoLiquida: _comissaoLiquida,
        percentualGerente: _percentualGerente,
        valorGerente: _valorGerente,
        percentualCaixa: _percentualCaixa,
        valorCaixa: _valorCaixa,
        percentualSocios: _percentualSocios,
        valorSocios: _valorSocios,
        valorPremiacao: _valorPremiacao,
        percentualPremiacaoImobiliaria: _percentualPremiacaoImobiliaria,
        valorPremiacaoImobiliaria: _valorPremiacaoImobiliaria,
        percentualPremiacaoGerente: _percentualPremiacaoGerente,
        valorPremiacaoGerente: _valorPremiacaoGerente,
        percentualPremiacaoImposto: _percentualPremiacaoImposto,
        valorPremiacaoImposto: _valorPremiacaoImposto,
        valorPremiacaoRestante: _valorPremiacaoRestante,
        quantidadeParcelas: _quantidadeParcelas,
        parcelas: _parcelasRecebimento,
        pagamentos: _pagamentos,
        ...corretorResult
      } = result;
      return corretorResult;
    }
    if (requester.role === Role.gerente) {
      const {
        percentualCaixa: _percentualCaixa,
        valorCaixa: _valorCaixa,
        percentualSocios: _percentualSocios,
        valorSocios: _valorSocios,
        percentualPremiacaoImobiliaria: _percentualPremiacaoImobiliaria,
        valorPremiacaoImobiliaria: _valorPremiacaoImobiliaria,
        parcelas,
        ...publicResult
      } = result;
      return {
        ...publicResult,
        parcelas: parcelas.map((parcela) => {
          const {
            percentualCaixa: _parcelaCaixa,
            valorCaixa: _parcelaValorCaixa,
            percentualSocios: _parcelaSocios,
            valorSocios: _parcelaValorSocios,
            ...resto
          } = parcela;
          return resto;
        }),
      };
    }
    return result;
  }

  private calculateComissao(
    vgv: number,
    input: {
      percentualImobiliaria: number;
      percentualIss?: number;
      percentualTributos: number;
      percentualCorretor: number;
      percentualGerente: number;
      percentualCaixa: number;
      percentualSocios: number;
    },
    options?: { allowIncomplete?: boolean },
  ) {
    const splitTotal =
      input.percentualCorretor +
      input.percentualGerente +
      input.percentualCaixa +
      input.percentualSocios;
    if (!options?.allowIncomplete && Math.abs(splitTotal - 100) > 0.0001) {
      throw new BadRequestException(
        "Os percentuais da comissão líquida devem somar 100%.",
      );
    }
    const decimal = (value: number) => new Prisma.Decimal(value.toString());
    const percent = (value: number) => decimal(value).div(100);
    const money = (value: Prisma.Decimal) => value.toDecimalPlaces(2);
    const vgvDecimal = money(decimal(vgv));
    const comissaoBruta = money(
      vgvDecimal.mul(percent(input.percentualImobiliaria)),
    );
    const percentualIss = input.percentualIss ?? 0;
    const valorIss = money(comissaoBruta.mul(percent(percentualIss)));
    const aposIss = money(comissaoBruta.minus(valorIss));
    const valorTributos = money(aposIss.mul(percent(input.percentualTributos)));
    const comissaoLiquida = money(aposIss.minus(valorTributos));
    const valorCorretor = money(
      comissaoLiquida.mul(percent(input.percentualCorretor)),
    );
    const valorGerente = money(
      comissaoLiquida.mul(percent(input.percentualGerente)),
    );
    const valorCaixa = money(
      comissaoLiquida.mul(percent(input.percentualCaixa)),
    );
    // O último split absorve eventual centavo residual do arredondamento.
    const valorSocios = money(
      comissaoLiquida
        .minus(valorCorretor)
        .minus(valorGerente)
        .minus(valorCaixa),
    );
    return {
      vgv: vgvDecimal,
      percentualImobiliaria: input.percentualImobiliaria,
      comissaoBruta,
      percentualIss,
      valorIss,
      percentualTributos: input.percentualTributos,
      valorTributos,
      comissaoLiquida,
      percentualCorretor: input.percentualCorretor,
      valorCorretor,
      percentualGerente: input.percentualGerente,
      valorGerente,
      percentualCaixa: input.percentualCaixa,
      valorCaixa,
      percentualSocios: input.percentualSocios,
      valorSocios,
    };
  }

  private calculateComissaoDoLancamento(
    vgv: number,
    input: {
      percentualImobiliaria: number;
      percentualIss?: number;
      percentualTributos: number;
      percentualCorretor: number;
      percentualGerente: number;
      percentualCaixa: number;
      percentualSocios: number;
      quantidadeParcelas?: number;
      parcelas?: Array<{
        percentualImobiliaria?: number;
        percentualIss?: number;
        percentualTributos?: number;
        percentualCorretor?: number;
        percentualGerente?: number;
        percentualCaixa?: number;
        percentualSocios?: number;
      }>;
    },
    options?: { allowIncomplete?: boolean },
  ) {
    const parcelas = input.parcelas ?? [];
    const quantidade = input.quantidadeParcelas ?? parcelas.length ?? 1;
    const parcelada =
      quantidade > 1 &&
      parcelas.length === quantidade &&
      parcelas.every((parcela) => parcela.percentualImobiliaria != null);
    if (!parcelada) {
      return this.calculateComissao(vgv, input, options);
    }

    const calculadas = parcelas.map((parcela, index) => {
      try {
        return this.calculateComissao(
          vgv,
          {
            percentualImobiliaria: Number(parcela.percentualImobiliaria) || 0,
            percentualIss: Number(parcela.percentualIss) || 0,
            percentualTributos: Number(parcela.percentualTributos) || 0,
            percentualCorretor: Number(parcela.percentualCorretor) || 0,
            percentualGerente: Number(parcela.percentualGerente) || 0,
            percentualCaixa: Number(parcela.percentualCaixa) || 0,
            percentualSocios: Number(parcela.percentualSocios) || 0,
          },
          options,
        );
      } catch (err) {
        if (err instanceof BadRequestException) {
          throw new BadRequestException(`Parcela ${index + 1}: ${err.message}`);
        }
        throw err;
      }
    });

    const soma = (
      pegar: (item: (typeof calculadas)[number]) => Prisma.Decimal,
    ) =>
      calculadas.reduce(
        (acc, item) => acc.plus(pegar(item)),
        new Prisma.Decimal(0),
      );
    const comissaoBruta = soma((item) => item.comissaoBruta);
    const valorIss = soma((item) => item.valorIss);
    const valorTributos = soma((item) => item.valorTributos);
    const comissaoLiquida = soma((item) => item.comissaoLiquida);
    const valorCorretor = soma((item) => item.valorCorretor);
    const valorGerente = soma((item) => item.valorGerente);
    const valorCaixa = soma((item) => item.valorCaixa);
    const valorSocios = soma((item) => item.valorSocios);
    const vgvDecimal = calculadas[0]?.vgv ?? new Prisma.Decimal(vgv);
    const percentualDe = (valor: Prisma.Decimal, base: Prisma.Decimal) =>
      base.lte(0) ? 0 : Number(valor.div(base).mul(100).toDecimalPlaces(4));

    return {
      vgv: vgvDecimal,
      percentualImobiliaria: percentualDe(comissaoBruta, vgvDecimal),
      comissaoBruta,
      percentualIss: percentualDe(valorIss, comissaoBruta),
      valorIss,
      percentualTributos: percentualDe(
        valorTributos,
        comissaoBruta.minus(valorIss),
      ),
      valorTributos,
      comissaoLiquida,
      percentualCorretor: percentualDe(valorCorretor, comissaoLiquida),
      valorCorretor,
      percentualGerente: percentualDe(valorGerente, comissaoLiquida),
      valorGerente,
      percentualCaixa: percentualDe(valorCaixa, comissaoLiquida),
      valorCaixa,
      percentualSocios: percentualDe(valorSocios, comissaoLiquida),
      valorSocios,
    };
  }

  private calculatePremiacao(
    input: {
      valorPremiacao?: number;
      percentualPremiacaoCorretor?: number;
      percentualPremiacaoImposto?: number;
      percentualPremiacaoImobiliaria?: number;
      percentualPremiacaoGerente?: number;
    },
    options?: { allowIncomplete?: boolean },
  ) {
    const decimal = (value: number) => new Prisma.Decimal(value.toString());
    const percent = (value: number) => decimal(value).div(100);
    const money = (value: Prisma.Decimal) => value.toDecimalPlaces(2);
    const total = money(
      decimal(Math.max(0, Number(input.valorPremiacao) || 0)),
    );
    const percCorretor = Number(input.percentualPremiacaoCorretor) || 0;
    const percImposto = Number(input.percentualPremiacaoImposto) || 0;
    const percImobiliaria = Number(input.percentualPremiacaoImobiliaria) || 0;
    const percGerente = Number(input.percentualPremiacaoGerente) || 0;
    const somaPercentual =
      percCorretor + percImposto + percImobiliaria + percGerente;
    if (
      total.gt(0) &&
      !options?.allowIncomplete &&
      Math.abs(somaPercentual - 100) > 0.0001
    ) {
      throw new BadRequestException(
        "Os percentuais da premiação devem somar 100%.",
      );
    }

    let valorPremiacaoCorretor = money(total.mul(percent(percCorretor)));
    let valorPremiacaoImposto = money(total.mul(percent(percImposto)));
    let valorPremiacaoImobiliaria = money(total.mul(percent(percImobiliaria)));
    let valorPremiacaoGerente = money(total.mul(percent(percGerente)));
    let restante = money(
      total
        .minus(valorPremiacaoCorretor)
        .minus(valorPremiacaoImposto)
        .minus(valorPremiacaoImobiliaria)
        .minus(valorPremiacaoGerente),
    );
    if (Math.abs(somaPercentual - 100) <= 0.0001 && !restante.eq(0)) {
      if (percGerente > 0) {
        valorPremiacaoGerente = money(valorPremiacaoGerente.plus(restante));
      } else if (percImobiliaria > 0) {
        valorPremiacaoImobiliaria = money(
          valorPremiacaoImobiliaria.plus(restante),
        );
      } else if (percImposto > 0) {
        valorPremiacaoImposto = money(valorPremiacaoImposto.plus(restante));
      } else {
        valorPremiacaoCorretor = money(valorPremiacaoCorretor.plus(restante));
      }
      restante = money(decimal(0));
    }

    return {
      valorPremiacao: total,
      percentualPremiacaoCorretor: percCorretor,
      valorPremiacaoCorretor,
      percentualPremiacaoImposto: percImposto,
      valorPremiacaoImposto,
      percentualPremiacaoImobiliaria: percImobiliaria,
      valorPremiacaoImobiliaria,
      percentualPremiacaoGerente: percGerente,
      valorPremiacaoGerente,
      valorPremiacaoRestante: restante,
    };
  }

  private comissaoTituloDescricao(
    row: { cliente: string; empreendimento: string },
    papelLabel: string,
  ) {
    const cliente = row.cliente.trim() || "Cliente";
    const emp = row.empreendimento.trim();
    const base = emp ? `${cliente} — ${emp}` : cliente;
    return `Comissão · ${papelLabel} — ${base}`;
  }

  private pecasFinanceirasDaComissao(
    row: {
      corretor: string;
      gerente: string;
      cliente: string;
      empreendimento: string;
      valorCaixa: Prisma.Decimal | number;
      valorSocios: Prisma.Decimal | number;
      valorCorretor: Prisma.Decimal | number;
      valorGerente: Prisma.Decimal | number;
      valorIss?: Prisma.Decimal | number;
      valorTributos: Prisma.Decimal | number;
      valorPremiacaoCorretor?: Prisma.Decimal | number;
      valorPremiacaoImposto?: Prisma.Decimal | number;
      valorPremiacaoImobiliaria?: Prisma.Decimal | number;
      valorPremiacaoGerente?: Prisma.Decimal | number;
      corretorId?: string | null;
      gerenteId?: string | null;
    },
    parcelasRecebimento?: Array<{
      percentual: Prisma.Decimal | number;
      percentualImobiliaria?: Prisma.Decimal | number;
      valorCaixa?: Prisma.Decimal | number;
      valorSocios?: Prisma.Decimal | number;
    }>,
    fatias?: Array<{
      userId: string;
      papel: string;
      valor: Prisma.Decimal | number;
      nome: string;
    }>,
  ) {
    const money = (value: Prisma.Decimal | number | undefined) => {
      const n = Number(value);
      return Number.isFinite(n) ? n : 0;
    };
    const pecasPessoas =
      fatias && fatias.length > 0
        ? fatias.map((fatia) => ({
            papel: papelTituloParticipante(
              fatia.papel === "gerente" ? "gerente" : "corretor",
              fatia.userId,
              fatia.papel === "gerente" ? row.gerenteId : row.corretorId,
            ),
            label: fatia.papel === "gerente" ? "Gerente" : "Corretor",
            tipo: FinanceiroTituloTipo.pagar,
            valor: money(fatia.valor),
            categoria:
              fatia.papel === "gerente" ? "Comissão gerente" : "Comissão corretor",
            centro:
              fatia.papel === "gerente" ? "Comissão gerente" : "Comissão corretor",
            parceiroNome: fatia.nome.trim() || (fatia.papel === "gerente" ? "Gerente" : "Corretor"),
          }))
        : [
            {
              papel: "corretor",
              label: "Corretor",
              tipo: FinanceiroTituloTipo.pagar,
              valor: money(row.valorCorretor),
              categoria: "Comissão corretor",
              centro: "Comissão corretor",
              parceiroNome: row.corretor.trim() || "Corretor",
            },
            {
              papel: "gerente",
              label: "Gerente",
              tipo: FinanceiroTituloTipo.pagar,
              valor: money(row.valorGerente),
              categoria: "Comissão gerente",
              centro: "Comissão gerente",
              parceiroNome: row.gerente.trim() || "Gerente",
            },
          ];
    const pecas: Array<{
      papel: string;
      label: string;
      tipo: FinanceiroTituloTipo;
      valor: number;
      categoria: string;
      centro: string;
      parceiroNome: string;
    }> = [
      {
        papel: "caixa",
        label: "Caixa da imobiliária",
        tipo: FinanceiroTituloTipo.receber,
        valor: money(row.valorCaixa),
        categoria: "Comissão — Caixa",
        centro: "",
        parceiroNome: "Caixa da imobiliária",
      },
      {
        papel: "socios",
        label: "Sócios",
        tipo: FinanceiroTituloTipo.receber,
        valor: money(row.valorSocios),
        categoria: "Comissão — Sócios",
        centro: "",
        parceiroNome: "Sócios",
      },
      ...pecasPessoas,
      {
        papel: "iss",
        label: "ISS",
        tipo: FinanceiroTituloTipo.pagar,
        valor: money(row.valorIss),
        categoria: "ISS",
        centro: "Impostos",
        parceiroNome: "ISS",
      },
      {
        papel: "tributos",
        label: "Tributos",
        tipo: FinanceiroTituloTipo.pagar,
        valor: money(row.valorTributos),
        categoria: "Impostos",
        centro: "Impostos",
        parceiroNome: "Tributos",
      },
      {
        papel: "premiacao_corretor",
        label: "Premiação corretor",
        tipo: FinanceiroTituloTipo.pagar,
        valor: money(row.valorPremiacaoCorretor),
        categoria: "Premiação corretor",
        centro: "Premiação corretor",
        parceiroNome: row.corretor.trim() || "Corretor",
      },
      {
        papel: "premiacao_imposto",
        label: "Premiação imposto",
        tipo: FinanceiroTituloTipo.pagar,
        valor: money(row.valorPremiacaoImposto),
        categoria: "Premiação — Imposto",
        centro: "Impostos",
        parceiroNome: "Imposto",
      },
      {
        papel: "premiacao_imobiliaria",
        label: "Premiação imobiliária",
        tipo: FinanceiroTituloTipo.receber,
        valor: money(row.valorPremiacaoImobiliaria),
        categoria: "Premiação — Imobiliária",
        centro: "",
        parceiroNome: "Imobiliária",
      },
      {
        papel: "premiacao_gerente",
        label: "Premiação gerente",
        tipo: FinanceiroTituloTipo.pagar,
        valor: money(row.valorPremiacaoGerente),
        categoria: "Premiação gerente",
        centro: "Premiação gerente",
        parceiroNome: row.gerente.trim() || "Gerente",
      },
    ];
    const base = pecas.filter((p) => p.valor >= 0.01);
    if (!parcelasRecebimento || parcelasRecebimento.length <= 1) {
      return base.map((peca) => ({ ...peca, parcela: "" }));
    }
    const totalParcelas = parcelasRecebimento.length;
    const valoresProprios = parcelasRecebimento.some(
      (parcela) => Number(parcela.percentualImobiliaria) > 0,
    );
    const percentuaisRecebimento = parcelasRecebimento.map((parcela) =>
      Number(parcela.percentual),
    );
    return base.flatMap((peca) => {
      if (peca.tipo !== FinanceiroTituloTipo.receber) {
        return [{ ...peca, parcela: "" }];
      }
      const valoresParcelas =
        valoresProprios && (peca.papel === "caixa" || peca.papel === "socios")
          ? parcelasRecebimento.map((parcela) =>
              money(
                peca.papel === "caixa"
                  ? parcela.valorCaixa
                  : parcela.valorSocios,
              ),
            )
          : ratearValorPelasParcelas(peca.valor, percentuaisRecebimento);
      return valoresParcelas
        .map((valor, index) => ({
          ...peca,
          valor,
          parcela: `${index + 1}/${totalParcelas}`,
          label: `${peca.label} · Parcela ${index + 1}/${totalParcelas}`,
        }))
        .filter((fatia) => fatia.valor >= 0.01);
    });
  }

  private vencimentoDaParcela(
    row: {
      dataVenda: Date;
      dataPrevistaRecebimento: Date | null;
    },
    informado: string | undefined,
    index: number,
    semPrevisao?: boolean,
  ) {
    if (semPrevisao) return null;
    if (informado) return parseDayStart(informado);
    if (!row.dataPrevistaRecebimento) return null;
    const base = isoDateOnly(row.dataPrevistaRecebimento);
    const iso = vencimentoPadraoParcela(base, index);
    return iso ? parseDayStart(iso) : null;
  }

  private async persistParcelasRecebimento(
    row: {
      id: string;
      tenantId: string;
      vgv: Prisma.Decimal | number;
      comissaoBruta: Prisma.Decimal | number;
      percentualImobiliaria: Prisma.Decimal | number;
      percentualIss?: Prisma.Decimal | number;
      percentualTributos: Prisma.Decimal | number;
      percentualCorretor: Prisma.Decimal | number;
      percentualGerente: Prisma.Decimal | number;
      percentualCaixa: Prisma.Decimal | number;
      percentualSocios: Prisma.Decimal | number;
      valorCaixa: Prisma.Decimal | number;
      valorSocios: Prisma.Decimal | number;
      dataVenda: Date;
      dataPrevistaRecebimento: Date | null;
    },
    input: {
      quantidadeParcelas?: number;
      parcelas?: Array<{
        percentual?: number;
        percentualImobiliaria?: number;
        percentualIss?: number;
        percentualTributos?: number;
        percentualCorretor?: number;
        percentualGerente?: number;
        percentualCaixa?: number;
        percentualSocios?: number;
        vencimento?: string;
        semPrevisao?: boolean;
      }>;
    },
    options?: { allowIncomplete?: boolean; keepExistingIfOmitted?: boolean },
  ) {
    if (
      options?.keepExistingIfOmitted &&
      input.quantidadeParcelas == null &&
      input.parcelas == null
    ) {
      return this.prisma.financeiroComissao.findFirstOrThrow({
        where: { id: row.id, tenantId: row.tenantId },
        include: { parcelas: { orderBy: { numero: "asc" } } },
      });
    }

    const quantidade =
      input.quantidadeParcelas ??
      (input.parcelas && input.parcelas.length > 0 ? input.parcelas.length : 1);
    const lista = input.parcelas ?? [];
    const usaPercentuaisProprios =
      quantidade > 1 &&
      lista.length === quantidade &&
      lista.every((parcela) => parcela.percentualImobiliaria != null);

    const parentPercents = {
      percentualImobiliaria: Number(row.percentualImobiliaria),
      percentualIss: Number(row.percentualIss ?? 0),
      percentualTributos: Number(row.percentualTributos),
      percentualCorretor: Number(row.percentualCorretor),
      percentualGerente: Number(row.percentualGerente),
      percentualCaixa: Number(row.percentualCaixa),
      percentualSocios: Number(row.percentualSocios),
    };

    let data: Array<{
      tenantId: string;
      comissaoId: string;
      numero: number;
      percentual: number;
      valor: number;
      percentualImobiliaria: number;
      percentualIss: number;
      percentualTributos: number;
      percentualCorretor: number;
      percentualGerente: number;
      percentualCaixa: number;
      percentualSocios: number;
      valorCaixa: number;
      valorSocios: number;
      vencimento: Date | null;
      semPrevisao: boolean;
    }>;

    if (usaPercentuaisProprios) {
      if (!Number.isInteger(quantidade) || quantidade < 2) {
        throw new BadRequestException("Informe a quantidade de parcelas.");
      }
      if (quantidade > 60) {
        throw new BadRequestException(
          "A comissão pode ser recebida em no máximo 60 parcelas.",
        );
      }
      const calculadas = lista.map((parcela, index) => {
        try {
          return {
            parcela,
            values: this.calculateComissao(
              Number(row.vgv),
              {
                percentualImobiliaria:
                  Number(parcela.percentualImobiliaria) || 0,
                percentualIss: Number(parcela.percentualIss) || 0,
                percentualTributos: Number(parcela.percentualTributos) || 0,
                percentualCorretor: Number(parcela.percentualCorretor) || 0,
                percentualGerente: Number(parcela.percentualGerente) || 0,
                percentualCaixa: Number(parcela.percentualCaixa) || 0,
                percentualSocios: Number(parcela.percentualSocios) || 0,
              },
              { allowIncomplete: options?.allowIncomplete },
            ),
          };
        } catch (err) {
          if (err instanceof BadRequestException) {
            throw new BadRequestException(
              `Parcela ${index + 1}: ${err.message}`,
            );
          }
          throw err;
        }
      });
      const totalBruto = calculadas.reduce(
        (acc, item) => acc + Number(item.values.comissaoBruta),
        0,
      );
      const percentuaisBrutos = calculadas.map((item) =>
        totalBruto > 0
          ? Math.round(
              (Number(item.values.comissaoBruta) / totalBruto) * 10000,
            ) / 100
          : Math.round((100 / quantidade) * 100) / 100,
      );
      if (totalBruto > 0 && percentuaisBrutos.length > 0) {
        const somaAnterior = percentuaisBrutos
          .slice(0, -1)
          .reduce((acc, percentual) => acc + percentual, 0);
        percentuaisBrutos[percentuaisBrutos.length - 1] =
          Math.round((100 - somaAnterior) * 100) / 100;
      }
      data = calculadas.map((item, index) => ({
        tenantId: row.tenantId,
        comissaoId: row.id,
        numero: index + 1,
        percentual: percentuaisBrutos[index] ?? 0,
        valor: Number(item.values.comissaoBruta),
        percentualImobiliaria: Number(item.parcela.percentualImobiliaria) || 0,
        percentualIss: Number(item.parcela.percentualIss) || 0,
        percentualTributos: Number(item.parcela.percentualTributos) || 0,
        percentualCorretor: Number(item.parcela.percentualCorretor) || 0,
        percentualGerente: Number(item.parcela.percentualGerente) || 0,
        percentualCaixa: Number(item.parcela.percentualCaixa) || 0,
        percentualSocios: Number(item.parcela.percentualSocios) || 0,
        valorCaixa: Number(item.values.valorCaixa),
        valorSocios: Number(item.values.valorSocios),
        vencimento: this.vencimentoDaParcela(
          row,
          item.parcela.vencimento,
          index,
          item.parcela.semPrevisao ||
            (!row.dataPrevistaRecebimento && !item.parcela.vencimento),
        ),
        semPrevisao:
          Boolean(item.parcela.semPrevisao) ||
          (!row.dataPrevistaRecebimento && !item.parcela.vencimento),
      }));
    } else {
      const validacao = validarParcelasRecebimento(
        input.quantidadeParcelas,
        lista.map((parcela) => ({ percentual: Number(parcela.percentual) })),
        { allowIncomplete: options?.allowIncomplete },
      );
      if (!validacao.ok) {
        throw new BadRequestException(validacao.message);
      }
      const parcelas = montarParcelasRecebimento(
        Number(row.comissaoBruta),
        validacao.percentuais,
      );
      const caixas = valoresDasParcelas(
        Number(row.valorCaixa),
        validacao.percentuais,
      );
      const socios = valoresDasParcelas(
        Number(row.valorSocios),
        validacao.percentuais,
      );
      data = parcelas.map((parcela, index) => ({
        tenantId: row.tenantId,
        comissaoId: row.id,
        numero: parcela.numero,
        percentual: parcela.percentual,
        valor: parcela.valor,
        ...parentPercents,
        valorCaixa: caixas[index] ?? 0,
        valorSocios: socios[index] ?? 0,
        vencimento: this.vencimentoDaParcela(
          row,
          lista[index]?.vencimento,
          index,
          lista[index]?.semPrevisao ||
            (!row.dataPrevistaRecebimento && !lista[index]?.vencimento),
        ),
        semPrevisao:
          Boolean(lista[index]?.semPrevisao) ||
          (!row.dataPrevistaRecebimento && !lista[index]?.vencimento),
      }));
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.financeiroComissaoParcela.deleteMany({
        where: { comissaoId: row.id, tenantId: row.tenantId },
      });
      await tx.financeiroComissaoParcela.createMany({ data });
      const primeiraComData = data.find((parcela) => parcela.vencimento);
      await tx.financeiroComissao.update({
        where: { id: row.id },
        data: {
          dataPrevistaRecebimento: primeiraComData?.vencimento ?? null,
        },
      });
    });

    return this.prisma.financeiroComissao.findFirstOrThrow({
      where: { id: row.id, tenantId: row.tenantId },
      include: { parcelas: { orderBy: { numero: "asc" } } },
    });
  }

  private async repararRotulosDasParcelas(tenantId: string) {
    const rows = await this.prisma.financeiroComissao.findMany({
      where: {
        tenantId,
        status: { not: FinanceiroComissaoStatus.rascunho },
      },
      include: {
        parcelas: { select: { numero: true } },
        titulos: {
          select: { tipo: true, parcela: true },
        },
      },
    });
    for (const row of rows) {
      const total = Math.max(1, row.parcelas.length);
      const precisa = row.titulos.some((titulo) => {
        if (titulo.tipo !== FinanceiroTituloTipo.receber) return false;
        const parcela = titulo.parcela ?? "";
        if (total <= 1) return parcela !== "";
        const partes = parcela.split("/");
        return partes.length !== 2 || partes[1] !== String(total);
      });
      if (precisa) await this.syncTitulosDaComissao(row);
    }
  }

  private async syncComissoesParaTitulos(tenantId: string) {
    const rows = await this.prisma.financeiroComissao.findMany({
      where: {
        tenantId,
        status: { not: FinanceiroComissaoStatus.rascunho },
      },
      include: {
        titulos: { select: { comissaoPapel: true } },
      },
    });
    for (const row of rows) {
      const papeis = new Set(
        row.titulos.map((titulo) => titulo.comissaoPapel ?? ""),
      );
      const temPapel = (base: string) =>
        [...papeis].some(
          (papel) => papel === base || papel.startsWith(`${base}:`),
        );
      const faltaPagamento =
        (Number(row.valorCorretor) >= 0.01 && !temPapel("corretor")) ||
        (Number(row.valorGerente) >= 0.01 && !temPapel("gerente")) ||
        (Number(row.valorIss) >= 0.01 && !papeis.has("iss")) ||
        (Number(row.valorTributos) >= 0.01 && !papeis.has("tributos"));
      if (
        row.status === FinanceiroComissaoStatus.paga ||
        row.titulos.length === 0 ||
        faltaPagamento
      ) {
        await this.syncTitulosDaComissao(row);
      }
    }
  }

  private movimentoDaPecaComissao(
    peca: {
      tipo: FinanceiroTituloTipo;
      valor: number;
      categoria: string;
      centro: string;
      parceiroNome: string;
    },
    descricao: string,
    tenantId: string,
    tituloId: string,
    data: Date,
  ) {
    return {
      tenantId,
      data,
      descricao,
      parceiroNome: peca.parceiroNome,
      categoria: peca.categoria,
      centro: peca.centro,
      tipo:
        peca.tipo === FinanceiroTituloTipo.receber
          ? FinanceiroMovimentoTipo.entrada
          : FinanceiroMovimentoTipo.saida,
      valor: peca.valor,
      status: FinanceiroTituloStatus.pago,
      natureza:
        peca.tipo === FinanceiroTituloTipo.pagar
          ? FinanceiroDespesaNatureza.variavel
          : null,
      formaPagamento: "",
      tituloId,
    };
  }

  private async agruparTitulosParceladosDeComissao(tenantId: string) {
    const titulos = await this.prisma.financeiroTitulo.findMany({
      where: {
        tenantId,
        comissaoId: { not: null },
        parcela: { not: "" },
      },
      select: {
        id: true,
        comissaoId: true,
        comissaoPapel: true,
        grupoParcelasId: true,
      },
    });
    const grupos = new Map<string, typeof titulos>();
    for (const titulo of titulos) {
      const chave = `${titulo.comissaoId}|${titulo.comissaoPapel ?? ""}`;
      const lista = grupos.get(chave) ?? [];
      lista.push(titulo);
      grupos.set(chave, lista);
    }
    for (const lista of grupos.values()) {
      if (lista.length < 2) continue;
      const grupoParcelasId =
        lista.find((titulo) => titulo.grupoParcelasId)?.grupoParcelasId ??
        randomUUID();
      const ids = lista
        .filter((titulo) => titulo.grupoParcelasId !== grupoParcelasId)
        .map((titulo) => titulo.id);
      if (ids.length === 0) continue;
      await this.prisma.financeiroTitulo.updateMany({
        where: { tenantId, id: { in: ids } },
        data: { grupoParcelasId },
      });
    }
  }

  private async syncTitulosDaComissao(row: {
    id: string;
    tenantId: string;
    corretor: string;
    gerente: string;
    cliente: string;
    empreendimento: string;
    dataVenda: Date;
    dataPrevistaRecebimento: Date | null;
    valorCaixa: Prisma.Decimal | number;
    valorSocios: Prisma.Decimal | number;
    valorCorretor: Prisma.Decimal | number;
    valorGerente: Prisma.Decimal | number;
    valorIss?: Prisma.Decimal | number;
    valorTributos: Prisma.Decimal | number;
    valorPremiacaoCorretor?: Prisma.Decimal | number;
    valorPremiacaoImposto?: Prisma.Decimal | number;
    valorPremiacaoImobiliaria?: Prisma.Decimal | number;
    valorPremiacaoGerente?: Prisma.Decimal | number;
    status: FinanceiroComissaoStatus;
  }) {
    if (row.status === FinanceiroComissaoStatus.rascunho) {
      await this.removeTitulosDaComissao(row.id, row.tenantId);
      return;
    }
    const parcelas = await this.prisma.financeiroComissaoParcela.findMany({
      where: { tenantId: row.tenantId, comissaoId: row.id },
      orderBy: { numero: "asc" },
    });
    const fatias = await this.prisma.financeiroComissaoFatia.findMany({
      where: { comissaoId: row.id },
      include: { user: { select: { name: true } } },
    });
    const pecas = this.pecasFinanceirasDaComissao(
      row,
      parcelas.length > 1 ? parcelas : undefined,
      fatias.map((fatia) => ({
        userId: fatia.userId,
        papel: fatia.papel,
        valor: fatia.valor,
        nome: fatia.user.name,
      })),
    );
    const chavePeca = (papel: string | null | undefined, parcela: string) =>
      `${papel ?? ""}|${parcela}`;
    const existingAntes = await this.prisma.financeiroTitulo.findMany({
      where: { tenantId: row.tenantId, comissaoId: row.id },
      select: { comissaoPapel: true, grupoParcelasId: true, parcela: true },
    });
    const grupoPorPapel = new Map<string, string>();
    for (const peca of pecas) {
      if (!peca.parcela || grupoPorPapel.has(peca.papel)) continue;
      const existente = existingAntes.find(
        (titulo) =>
          titulo.comissaoPapel === peca.papel && titulo.grupoParcelasId,
      );
      grupoPorPapel.set(peca.papel, existente?.grupoParcelasId ?? randomUUID());
    }
    const grupoDaPeca = (peca: { papel: string; parcela: string }) =>
      peca.parcela ? (grupoPorPapel.get(peca.papel) ?? null) : null;
    const existing = await this.prisma.financeiroTitulo.findMany({
      where: { tenantId: row.tenantId, comissaoId: row.id },
      include: { movimento: true },
    });
    const claimed = new Set<string>();
    const tituloDaPeca = (peca: {
      papel: string;
      parcela: string;
      tipo: FinanceiroTituloTipo;
    }) => {
      const candidatos = existing.filter(
        (titulo) =>
          !claimed.has(titulo.id) &&
          titulo.comissaoPapel === peca.papel &&
          titulo.tipo === peca.tipo,
      );
      const exact = candidatos.find(
        (titulo) => (titulo.parcela ?? "") === peca.parcela,
      );
      const mesmoNumero = candidatos.find(
        (titulo) =>
          titulo.id !== exact?.id &&
          numeroDaParcelaTitulo(titulo.parcela) ===
            numeroDaParcelaTitulo(peca.parcela),
      );
      const escolhido =
        exact &&
        exact.status !== FinanceiroTituloStatus.pago &&
        mesmoNumero?.status === FinanceiroTituloStatus.pago
          ? mesmoNumero
          : (exact ?? mesmoNumero ?? null);
      if (escolhido) claimed.add(escolhido.id);
      return escolhido;
    };
    const escolhidos = new Map(
      pecas.map((peca) => [chavePeca(peca.papel, peca.parcela), tituloDaPeca(peca)]),
    );

    for (const titulo of existing) {
      if (!claimed.has(titulo.id)) {
        await this.prisma.$transaction(async (tx) => {
          await tx.financeiroMovimento.deleteMany({
            where: { tituloId: titulo.id },
          });
          await tx.financeiroTitulo.delete({ where: { id: titulo.id } });
        });
      }
    }

    const comissaoPaga = row.status === FinanceiroComissaoStatus.paga;
    const maiorParcelaAntes = existing
      .filter((titulo) => titulo.tipo === FinanceiroTituloTipo.receber)
      .reduce(
        (maior, titulo) =>
          Math.max(maior, numeroDaParcelaTitulo(titulo.parcela)),
        1,
      );
    const maiorParcelaDepois = parcelas.length > 1 ? parcelas.length : 1;
    const parcelamentoAmpliado = maiorParcelaDepois > maiorParcelaAntes;
    const dataPagamentoDefault = parseDayStart(todayIsoBrasil());
    const vencimentoPadrao = row.dataPrevistaRecebimento ?? row.dataVenda;
    const vencimentoDaPeca = (parcela: string) => {
      if (!parcela) return vencimentoPadrao;
      const numero = Number(parcela.split("/")[0]);
      const encontrada = parcelas.find((item) => item.numero === numero);
      return encontrada?.vencimento ?? vencimentoPadrao;
    };

    for (const peca of pecas) {
      const descricao = this.comissaoTituloDescricao(row, peca.label);
      const chave = chavePeca(peca.papel, peca.parcela);
      const current = escolhidos.get(chave) ?? null;
      const jaPago = current?.status === FinanceiroTituloStatus.pago;
      const deveEstarPago =
        jaPago ||
        (comissaoPaga &&
          peca.tipo === FinanceiroTituloTipo.receber &&
          !parcelamentoAmpliado);
      const dataPagamento = deveEstarPago
        ? (current?.dataPagamento ?? dataPagamentoDefault)
        : null;
      const vencimento = vencimentoDaPeca(peca.parcela);

      if (current) {
        await this.prisma.financeiroTitulo.update({
          where: { id: current.id },
          data: {
            descricao,
            parceiroNome: peca.parceiroNome,
            categoria: peca.categoria,
            centro: peca.centro,
            valor: peca.valor,
            vencimento,
            status: deveEstarPago
              ? FinanceiroTituloStatus.pago
              : current.status === FinanceiroTituloStatus.cancelado ||
                  current.status === FinanceiroTituloStatus.atrasado
                ? current.status
                : FinanceiroTituloStatus.aberto,
            dataPagamento,
            comissaoPapel: peca.papel,
            parcela: peca.parcela,
            grupoParcelasId: grupoDaPeca(peca),
            natureza:
              peca.tipo === FinanceiroTituloTipo.pagar
                ? FinanceiroDespesaNatureza.variavel
                : null,
          },
        });
        if (deveEstarPago) {
          const dataMov = this.movimentoDaPecaComissao(
            peca,
            descricao,
            row.tenantId,
            current.id,
            dataPagamento ?? dataPagamentoDefault,
          );
          await this.prisma.financeiroMovimento.upsert({
            where: { tituloId: current.id },
            update: {
              descricao: dataMov.descricao,
              valor: dataMov.valor,
              categoria: dataMov.categoria,
              centro: dataMov.centro,
              parceiroNome: dataMov.parceiroNome,
              natureza: dataMov.natureza,
              tipo: dataMov.tipo,
              status: dataMov.status,
              data: dataMov.data,
            },
            create: dataMov,
          });
        } else if (current.movimento) {
          await this.prisma.financeiroMovimento.delete({
            where: { id: current.movimento.id },
          });
        }
        continue;
      }

      await this.prisma.$transaction(async (tx) => {
        const titulo = await tx.financeiroTitulo.create({
          data: {
            tenantId: row.tenantId,
            tipo: peca.tipo,
            descricao,
            parceiroNome: peca.parceiroNome,
            categoria: peca.categoria,
            centro: peca.centro,
            vencimento,
            dataPagamento: deveEstarPago ? dataPagamentoDefault : null,
            valor: peca.valor,
            status: deveEstarPago
              ? FinanceiroTituloStatus.pago
              : FinanceiroTituloStatus.aberto,
            parcela: peca.parcela,
            grupoParcelasId: grupoDaPeca(peca),
            comissaoId: row.id,
            comissaoPapel: peca.papel,
            natureza:
              peca.tipo === FinanceiroTituloTipo.pagar
                ? FinanceiroDespesaNatureza.variavel
                : null,
          },
        });
        if (deveEstarPago) {
          const dataMov = this.movimentoDaPecaComissao(
            peca,
            descricao,
            row.tenantId,
            titulo.id,
            dataPagamentoDefault,
          );
          await tx.financeiroMovimento.upsert({
            where: { tituloId: titulo.id },
            update: {
              descricao: dataMov.descricao,
              valor: dataMov.valor,
              categoria: dataMov.categoria,
              centro: dataMov.centro,
              parceiroNome: dataMov.parceiroNome,
              natureza: dataMov.natureza,
              tipo: dataMov.tipo,
              status: dataMov.status,
              data: dataMov.data,
            },
            create: dataMov,
          });
        }
      });
    }

    await this.sincronizarStatusComissaoPelosTitulos(row.id, row.tenantId);
  }

  private async reabrirTitulosDaComissao(comissaoId: string, tenantId: string) {
    const titulos = await this.prisma.financeiroTitulo.findMany({
      where: {
        tenantId,
        comissaoId,
        tipo: FinanceiroTituloTipo.receber,
      },
      select: { id: true },
    });
    if (titulos.length === 0) return;
    const ids = titulos.map((t) => t.id);
    await this.prisma.$transaction(async (tx) => {
      await tx.financeiroMovimento.deleteMany({
        where: { tituloId: { in: ids } },
      });
      await tx.financeiroTitulo.updateMany({
        where: { id: { in: ids } },
        data: {
          status: FinanceiroTituloStatus.aberto,
          dataPagamento: null,
        },
      });
    });
  }

  private async sincronizarStatusComissaoPelosTitulos(
    comissaoId: string,
    tenantId: string,
  ) {
    const comissao = await this.prisma.financeiroComissao.findFirst({
      where: { id: comissaoId, tenantId },
    });
    if (!comissao) return;
    const titulos = await this.prisma.financeiroTitulo.findMany({
      where: { tenantId, comissaoId },
      select: { status: true, tipo: true },
    });
    const receber = titulos.filter(
      (t) => t.tipo === FinanceiroTituloTipo.receber,
    );
    const receberTodosPagos =
      receber.length > 0 &&
      receber.every((t) => t.status === FinanceiroTituloStatus.pago);

    if (
      receberTodosPagos &&
      comissao.status !== FinanceiroComissaoStatus.paga
    ) {
      await this.prisma.financeiroComissao.update({
        where: { id: comissaoId },
        data: { status: FinanceiroComissaoStatus.paga },
      });
      return;
    }

    if (
      !receberTodosPagos &&
      comissao.status === FinanceiroComissaoStatus.paga
    ) {
      await this.prisma.financeiroComissao.update({
        where: { id: comissaoId },
        data: { status: FinanceiroComissaoStatus.pendente },
      });
    }
  }

  private async removeTitulosDaComissao(comissaoId: string, tenantId: string) {
    const titulos = await this.prisma.financeiroTitulo.findMany({
      where: { tenantId, comissaoId },
      select: { id: true },
    });
    if (titulos.length === 0) return;
    const ids = titulos.map((t) => t.id);
    await this.prisma.$transaction(async (tx) => {
      await tx.financeiroMovimento.deleteMany({
        where: { tituloId: { in: ids } },
      });
      await tx.financeiroTitulo.deleteMany({
        where: { id: { in: ids } },
      });
    });
  }

  private comPercentuaisDasFatias<T extends {
    percentualCorretor: number;
    percentualGerente: number;
    fatias?: FatiaComissaoInput[];
  }>(dto: T): T {
    if (!dto.fatias?.length) return dto;
    const erro = validarFatiasComissao(dto.fatias);
    if (erro) throw new BadRequestException(erro);
    return { ...dto, ...somarFatiasPorPapel(dto.fatias) };
  }

  private async persistFatiasDaComissao(
    row: {
      id: string;
      comissaoLiquida: Prisma.Decimal | number;
      valorCorretor: Prisma.Decimal | number;
      valorGerente: Prisma.Decimal | number;
    },
    fatias?: FatiaComissaoInput[],
  ) {
    if (!fatias) return;
    if (fatias.length === 0) {
      await this.prisma.financeiroComissaoFatia.deleteMany({
        where: { comissaoId: row.id },
      });
      return;
    }
    const erro = validarFatiasComissao(fatias);
    if (erro) throw new BadRequestException(erro);
    const liquida = Number(row.comissaoLiquida);
    const valores = fatias.map((fatia) => ({
      ...fatia,
      valor: Math.round(((liquida * fatia.percentual) / 100) * 100) / 100,
    }));
    const ajustar = (papel: "corretor" | "gerente", alvo: number) => {
      const doPapel = valores.filter((item) => item.papel === papel);
      if (doPapel.length === 0) return;
      const soma = doPapel.reduce((total, item) => total + item.valor, 0);
      const delta = Math.round((alvo - soma) * 100) / 100;
      doPapel[doPapel.length - 1].valor =
        Math.round((doPapel[doPapel.length - 1].valor + delta) * 100) / 100;
    };
    ajustar("corretor", Number(row.valorCorretor));
    ajustar("gerente", Number(row.valorGerente));
    await this.prisma.$transaction([
      this.prisma.financeiroComissaoFatia.deleteMany({
        where: { comissaoId: row.id },
      }),
      this.prisma.financeiroComissaoFatia.createMany({
        data: valores.map((fatia) => ({
          comissaoId: row.id,
          userId: fatia.userId,
          papel: fatia.papel,
          percentual: fatia.percentual,
          valor: fatia.valor,
        })),
      }),
    ]);
  }

  private async repararComissoesDesatualizadas(tenantId: string) {
    const comissoes = await this.prisma.financeiroComissao.findMany({
      where: {
        tenantId,
        documentacaoId: { not: null },
        status: { not: FinanceiroComissaoStatus.rascunho },
      },
      select: {
        documentacaoId: true,
        percentualCorretor: true,
        percentualGerente: true,
        fatias: { select: { userId: true, papel: true, percentual: true } },
      },
    });
    const documentacaoIds = [
      ...new Set(
        comissoes
          .map((item) => item.documentacaoId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    if (documentacaoIds.length === 0) return;
    const participantes = await this.prisma.documentacaoParticipante.findMany({
      where: { documentacaoId: { in: documentacaoIds } },
      select: {
        documentacaoId: true,
        userId: true,
        papel: true,
        percentualVgv: true,
      },
    });
    const porVenda = new Map<string, typeof participantes>();
    for (const item of participantes) {
      const lista = porVenda.get(item.documentacaoId) ?? [];
      lista.push(item);
      porVenda.set(item.documentacaoId, lista);
    }
    const vendas = new Set<string>();
    for (const comissao of comissoes) {
      if (!comissao.documentacaoId || vendas.has(comissao.documentacaoId)) continue;
      const daVenda = porVenda.get(comissao.documentacaoId) ?? [];
      if (daVenda.length === 0) continue;
      const desatualizada = comissaoDesatualizadaPelosParticipantes(
        daVenda.map((item) => ({
          userId: item.userId,
          papel: item.papel === "gerente" ? "gerente" : "corretor",
          percentualVgv: Number(item.percentualVgv),
        })),
        comissao.fatias.map((fatia) => ({
          userId: fatia.userId,
          papel: fatia.papel,
          percentual: Number(fatia.percentual),
        })),
        Number(comissao.percentualCorretor),
        Number(comissao.percentualGerente),
      );
      if (desatualizada) vendas.add(comissao.documentacaoId);
    }
    for (const documentacaoId of vendas) {
      try {
        await this.sincronizarComissoesDaDocumentacao(documentacaoId, tenantId);
      } catch {
        // A lista continua mesmo se uma venda não puder ser realinhada.
      }
    }
  }

  async sincronizarComissoesDaDocumentacao(
    documentacaoId: string,
    tenantId: string,
  ) {
    const participantes = await this.prisma.documentacaoParticipante.findMany({
      where: { documentacaoId },
      include: { user: { select: { name: true } } },
    });
    if (participantes.length === 0) return;
    const comissoes = await this.prisma.financeiroComissao.findMany({
      where: { tenantId, documentacaoId },
    });
    const nomes = (papel: "corretor" | "gerente") =>
      participantes
        .filter((item) => item.papel === papel)
        .map((item) => item.user.name.trim())
        .filter(Boolean)
        .join(", ");
    const principais = principaisDaParticipacao(
      participantes.map((item) => ({
        userId: item.userId,
        papel: item.papel === "gerente" ? "gerente" : "corretor",
        percentualVgv: Number(item.percentualVgv),
      })),
    );
    for (const comissao of comissoes) {
      const fatias = fatiasDaComissaoPelosParticipantes(
        participantes.map((item) => ({
          userId: item.userId,
          papel: item.papel === "gerente" ? "gerente" : "corretor",
          percentualVgv: Number(item.percentualVgv),
        })),
        Number(comissao.percentualCorretor),
        Number(comissao.percentualGerente),
      );
      const aindaParticipa = (
        papel: "corretor" | "gerente",
        userId: string | null,
      ) =>
        Boolean(
          userId &&
            participantes.some(
              (item) => item.userId === userId && item.papel === papel,
            ),
        );
      const saved = await this.prisma.financeiroComissao.update({
        where: { id: comissao.id },
        data: {
          corretorId: aindaParticipa("corretor", comissao.corretorId)
            ? comissao.corretorId
            : (principais.corretorId ?? comissao.corretorId),
          gerenteId: aindaParticipa("gerente", comissao.gerenteId)
            ? comissao.gerenteId
            : principais.gerenteId,
          corretor: nomes("corretor") || comissao.corretor,
          gerente: nomes("gerente"),
        },
      });
      await this.persistFatiasDaComissao(saved, fatias);
      await this.syncTitulosDaComissao(saved);
    }
  }

  private async atualizarParticipacaoDaVenda(
    documentacaoId: string,
    tenantId: string,
    participantes: ParticipanteVendaInput[],
  ) {
    const participantesNormalizados = normalizarParticipantesVenda(participantes);
    const erro = validarParticipantesVenda(participantesNormalizados);
    if (erro) throw new BadRequestException(erro);
    participantes = participantesNormalizados;
    const ids = participantes.map((item) => item.userId);
    const users = await this.prisma.user.findMany({
      where: { tenantId, id: { in: ids } },
      select: { id: true },
    });
    if (users.length !== ids.length) {
      throw new BadRequestException("Participante inválido.");
    }
    const principais = principaisDaParticipacao(participantes);
    await this.prisma.$transaction([
      this.prisma.documentacaoParticipante.deleteMany({
        where: { documentacaoId },
      }),
      this.prisma.documentacaoParticipante.createMany({
        data: participantes.map((item) => ({
          documentacaoId,
          userId: item.userId,
          papel: item.papel,
          percentualVgv: item.percentualVgv,
          principal:
            (item.papel === "corretor" && item.userId === principais.corretorId) ||
            (item.papel === "gerente" && item.userId === principais.gerenteId),
        })),
      }),
      this.prisma.documentacao.update({
        where: { id: documentacaoId },
        data: {
          corretorId: principais.corretorId,
          gerenteId: principais.gerenteId,
        },
      }),
    ]);
  }

  private loadComissaoParaMapa(id: string, tenantId: string) {
    return this.prisma.financeiroComissao.findFirstOrThrow({
      where: { id, tenantId },
      include: {
        notaFiscal: true,
        documentacao: {
          select: {
            construtora: { select: { nome: true } },
            participantes: {
              select: {
                userId: true,
                papel: true,
                percentualVgv: true,
                user: { select: { name: true } },
              },
            },
          },
        },
        parcelas: { orderBy: { numero: "asc" } },
        fatias: {
          include: { user: { select: { id: true, name: true } } },
        },
        titulos: {
          select: {
            id: true,
            tipo: true,
            parcela: true,
            status: true,
            valor: true,
            vencimento: true,
            dataPagamento: true,
            comissaoPapel: true,
          },
        },
      },
    });
  }

  private async findComissaoOrFail(id: string, requester: AuthenticatedUser) {
    const tenantId = resolveFinanceiroTenantId(requester);
    const row = await this.prisma.financeiroComissao.findFirst({
      where: { id, tenantId },
    });
    if (!row) throw new NotFoundException("Comissão não encontrada.");
    return row;
  }

  private async assertComissaoAccess(requester: AuthenticatedUser) {
    if (
      requester.role === Role.admin ||
      requester.role === Role.gerente ||
      requester.role === Role.corretor ||
      requester.role === Role.treinee ||
      requester.role === Role.super_admin ||
      requester.role === Role.financeiro ||
      hasUserModule(requester.role, requester.permissions, "comissao") ||
      hasUserModule(requester.role, requester.permissions, "financeiro")
    ) {
      const comissaoLiberada =
        moduleGrantedBeyondRole(
          requester.role,
          requester.permissions,
          "comissao",
        ) ||
        moduleGrantedBeyondRole(
          requester.role,
          requester.permissions,
          "financeiro",
        );
      if (isCorretorLike(requester.role) && !comissaoLiberada) {
        const tenantId = requester.tenantId;
        if (
          !tenantId ||
          !(await corretorTemVendaVinculada(this.prisma, {
            tenantId,
            userId: requester.id,
          }))
        ) {
          throw new ForbiddenException(
            "Comissões ficam disponíveis quando houver uma venda vinculada.",
          );
        }
      }
      return;
    }
    throw new ForbiddenException("Você não possui acesso às comissões.");
  }

  /** Permissão de Financeiro equivale ao admin dentro do módulo. */
  private veVendasGerais(requester: AuthenticatedUser): boolean {
    return (
      moduleGrantedBeyondRole(
        requester.role,
        requester.permissions,
        "financeiro",
      ) ||
      moduleGrantedBeyondRole(requester.role, requester.permissions, "comissao")
    );
  }

  private assertComissaoWrite(requester: AuthenticatedUser) {
    if (
      moduleGrantedBeyondRole(
        requester.role,
        requester.permissions,
        "comissao",
      ) ||
      moduleGrantedBeyondRole(
        requester.role,
        requester.permissions,
        "financeiro",
      )
    ) {
      return;
    }
    if (
      requester.role !== Role.admin &&
      requester.role !== Role.super_admin &&
      requester.role !== Role.financeiro
    ) {
      throw new ForbiddenException(
        "Somente administradores gerenciam comissões.",
      );
    }
  }

  private assertAccess(requester: AuthenticatedUser) {
    if (
      requester.role === Role.admin ||
      requester.role === Role.gerente ||
      requester.role === Role.super_admin ||
      requester.role === Role.financeiro ||
      hasUserModule(requester.role, requester.permissions, "financeiro")
    ) {
      return;
    }
    throw new ForbiddenException(
      "Módulo financeiro disponível para admin, gerente, financeiro e super admin.",
    );
  }

  private assertWrite(requester: AuthenticatedUser) {
    this.assertAccess(requester);
  }

  /** Centro de despesas / recebimentos: só imobiliária (não plataforma). */
  private assertTenantCentrosModule(requester: AuthenticatedUser) {
    if (requester.role === Role.super_admin) {
      throw new ForbiddenException(
        "Centro de despesas e centro de recebimentos não estão disponíveis na plataforma.",
      );
    }
  }
}
