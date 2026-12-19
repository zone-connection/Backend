import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CrmComercialCatalogService } from './crm-comercial-catalog.service';
import { GoalQueryDto, PeriodQueryDto, UpsertGoalDto } from './crm-comercial.dto';
import { monthBounds, rangeBounds } from './crm-comercial.rules';

@Injectable()
export class CrmComercialDashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CrmComercialCatalogService,
  ) {}

  async dashboard(query: PeriodQueryDto) {
    await this.catalog.ensureDefaults();
    const { de, ate } = rangeBounds(query.de, query.ate);
    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const monthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));

    const [
      totalImobiliarias,
      emAndamento,
      demonstracoesMes,
      convertidosMes,
      atividadesPendentes,
      followUpsAtrasados,
      contatosRealizados,
      semRetorno,
      convertidosPeriodo,
      perdidosPeriodo,
      oportunidadesPeriodo,
    ] = await Promise.all([
      this.prisma.prospectCompany.count(),
      this.prisma.prospectOpportunity.count({ where: { stage: { kind: 'aberto' } } }),
      this.prisma.prospectActivity.count({
        where: {
          status: 'concluida',
          concluidaEm: { gte: monthStart, lt: monthEnd },
          type: { nome: { contains: 'Demonstr', mode: 'insensitive' } },
        },
      }),
      this.prisma.prospectOpportunity.count({
        where: { convertidaEm: { gte: monthStart, lt: monthEnd } },
      }),
      this.prisma.prospectActivity.count({ where: { status: 'pendente' } }),
      this.prisma.prospectActivity.count({
        where: { status: 'pendente', data: { lt: new Date(now.toISOString().slice(0, 10)) } },
      }),
      this.prisma.prospectInteraction.count({
        where: {
          ocorreuEm: { gte: de, lte: ate },
          tipo: { in: ['primeiro_contato', 'whatsapp', 'ligacao', 'reuniao', 'retorno', 'demonstracao'] },
        },
      }),
      this.prisma.prospectOpportunity.count({
        where: {
          stage: { kind: 'aberto', slug: { not: 'nao-contatado' } },
          OR: [
            { ultimoContatoEm: null },
            { ultimoContatoEm: { lt: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000) } },
          ],
        },
      }),
      this.prisma.prospectOpportunity.count({
        where: { convertidaEm: { gte: de, lte: ate } },
      }),
      this.prisma.prospectOpportunity.count({
        where: { stage: { kind: 'perdido' }, updatedAt: { gte: de, lte: ate } },
      }),
      this.prisma.prospectOpportunity.count({
        where: { createdAt: { gte: de, lte: ate } },
      }),
    ]);

    const [porOrigem, motivosPerda, porEtapa, objecoes, conversoesMes, novasConquistas] =
      await Promise.all([
        this.prisma.prospectCompany.groupBy({
          by: ['sourceId'],
          _count: { _all: true },
        }),
        this.prisma.prospectOpportunity.groupBy({
          by: ['lossReasonId'],
          where: { lossReasonId: { not: null } },
          _count: { _all: true },
        }),
        this.prisma.prospectOpportunity.groupBy({
          by: ['stageId'],
          _count: { _all: true },
        }),
        this.prisma.prospectObjection.groupBy({
          by: ['typeId'],
          _count: { _all: true },
        }),
        this.monthlyConversions(),
        this.monthlyWins(),
      ]);

    const sources = await this.prisma.prospectSource.findMany();
    const reasons = await this.prisma.prospectLossReason.findMany();
    const stages = await this.prisma.prospectStage.findMany();
    const objectionTypes = await this.prisma.prospectObjectionType.findMany();
    const sourceName = new Map(sources.map((item) => [item.id, item.nome]));
    const reasonName = new Map(reasons.map((item) => [item.id, item.nome]));
    const stageName = new Map(stages.map((item) => [item.id, item.nome]));
    const objectionName = new Map(objectionTypes.map((item) => [item.id, item.nome]));

    const receita = await this.receitaMensal();
    const fechadas = convertidosPeriodo + perdidosPeriodo;
    const taxaConversao = fechadas === 0 ? 0 : Math.round((convertidosPeriodo / fechadas) * 1000) / 10;

    return {
      periodo: { de: de.toISOString(), ate: ate.toISOString() },
      indicadores: {
        totalImobiliarias,
        oportunidadesEmAndamento: emAndamento,
        demonstracoesMes,
        convertidosMes,
        atividadesPendentes,
        followUpsAtrasados,
        taxaConversao,
        contatosRealizados,
        semRetorno,
        receitaMensal: receita.valor,
        receitaDisponivel: receita.disponivel,
        oportunidadesPeriodo,
      },
      porOrigem: porOrigem.map((row) => ({
        id: row.sourceId,
        nome: row.sourceId ? sourceName.get(row.sourceId) ?? 'Sem origem' : 'Sem origem',
        total: row._count._all,
      })),
      motivosPerda: motivosPerda
        .map((row) => ({
          id: row.lossReasonId,
          nome: row.lossReasonId ? reasonName.get(row.lossReasonId) ?? 'Motivo removido' : 'Sem motivo',
          total: row._count._all,
        }))
        .sort((a, b) => b.total - a.total),
      porEtapa: porEtapa.map((row) => ({
        id: row.stageId,
        nome: stageName.get(row.stageId) ?? 'Etapa',
        total: row._count._all,
      })),
      objecoes: objecoes
        .map((row) => ({
          id: row.typeId,
          nome: row.typeId ? objectionName.get(row.typeId) ?? 'Sem tipo' : 'Sem tipo',
          total: row._count._all,
        }))
        .sort((a, b) => b.total - a.total),
      conversoesPorMes: conversoesMes,
      conquistasPorMes: novasConquistas,
    };
  }

  async getGoal(query: GoalQueryDto) {
    const periodo = query.periodo && /^\d{4}-\d{2}$/.test(query.periodo)
      ? query.periodo
      : currentPeriod();
    const { de, ate } = monthBounds(periodo);
    const goal = await this.prisma.prospectGoal.findUnique({ where: { periodo } });
    const realizado = await this.progress(de, ate);
    return {
      periodo,
      meta: goal ?? {
        periodo,
        prospectadas: 0,
        primeirosContatos: 0,
        demonstracoes: 0,
        propostas: 0,
        convertidos: 0,
      },
      realizado,
    };
  }

  async saveGoal(dto: UpsertGoalDto) {
    if (!/^\d{4}-\d{2}$/.test(dto.periodo)) {
      const { BadRequestException } = await import('@nestjs/common');
      throw new BadRequestException('Informe o período no formato AAAA-MM.');
    }
    return this.prisma.prospectGoal.upsert({
      where: { periodo: dto.periodo },
      create: dto,
      update: {
        prospectadas: dto.prospectadas,
        primeirosContatos: dto.primeirosContatos,
        demonstracoes: dto.demonstracoes,
        propostas: dto.propostas,
        convertidos: dto.convertidos,
      },
    });
  }

  private async progress(de: Date, ate: Date) {
    const [prospectadas, primeirosContatos, demonstracoes, propostas, convertidos] =
      await Promise.all([
        this.prisma.prospectCompany.count({ where: { createdAt: { gte: de, lt: ate } } }),
        this.prisma.prospectInteraction.count({
          where: { tipo: 'primeiro_contato', ocorreuEm: { gte: de, lt: ate } },
        }),
        this.prisma.prospectActivity.count({
          where: {
            status: 'concluida',
            concluidaEm: { gte: de, lt: ate },
            type: { nome: { contains: 'Demonstr', mode: 'insensitive' } },
          },
        }),
        this.prisma.prospectInteraction.count({
          where: { tipo: 'envio_proposta', ocorreuEm: { gte: de, lt: ate } },
        }),
        this.prisma.prospectOpportunity.count({
          where: { convertidaEm: { gte: de, lt: ate } },
        }),
      ]);
    return { prospectadas, primeirosContatos, demonstracoes, propostas, convertidos };
  }

  private async monthlyConversions() {
    const rows = await this.prisma.$queryRaw<Array<{ mes: string; total: bigint }>>`
      SELECT to_char(date_trunc('month', "convertidaEm"), 'YYYY-MM') AS mes,
             COUNT(*)::bigint AS total
      FROM "prospect_opportunities"
      WHERE "convertidaEm" IS NOT NULL
        AND "convertidaEm" >= (date_trunc('month', NOW()) - INTERVAL '11 months')
      GROUP BY 1
      ORDER BY 1
    `;
    return fillMonths(rows);
  }

  private async monthlyWins() {
    const rows = await this.prisma.$queryRaw<Array<{ mes: string; total: bigint }>>`
      SELECT to_char(date_trunc('month', "createdAt"), 'YYYY-MM') AS mes,
             COUNT(*)::bigint AS total
      FROM "prospect_companies"
      WHERE "createdAt" >= (date_trunc('month', NOW()) - INTERVAL '11 months')
      GROUP BY 1
      ORDER BY 1
    `;
    return fillMonths(rows);
  }

  private async receitaMensal(): Promise<{ valor: number; disponivel: boolean }> {
    const converted = await this.prisma.prospectOpportunity.findMany({
      where: { tenantId: { not: null }, convertidaEm: { not: null } },
      select: { tenantId: true },
    });
    const tenantIds = converted
      .map((row) => row.tenantId)
      .filter((id): id is string => Boolean(id));
    if (tenantIds.length === 0) return { valor: 0, disponivel: false };

    const tables = await this.prisma.$queryRaw<Array<{ table_name: string }>>`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name IN ('billing_subscriptions', 'subscriptions', 'tenant_subscriptions')
    `;
    if (tables.length === 0) return { valor: 0, disponivel: false };
    return { valor: 0, disponivel: false };
  }
}

function currentPeriod() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function fillMonths(rows: Array<{ mes: string; total: bigint }>) {
  const map = new Map(rows.map((row) => [row.mes, Number(row.total)]));
  const result: Array<{ mes: string; total: number }> = [];
  const now = new Date();
  for (let i = 11; i >= 0; i -= 1) {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const mes = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
    result.push({ mes, total: map.get(mes) ?? 0 });
  }
  return result;
}
