import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  AgendamentoStatus,
  AgendamentoTipo,
  ContatoTipo,
  CatalogType,
  FunilEtapaPapel,
  FunilTipo,
  Prisma,
  Role,
  TenantPlano,
  TriagemOrigem,
  UserStatus,
  AtrasoLiberacaoDestino,
  InteresseEmpreendimentoStatus,
  LeadAtribuicaoAcao,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import {
  requireTenantId,
  canViewLostLeads,
} from '../common/utils/tenant';
import { prismaTableOrderBy } from '../common/utils/table-sort';
import { canSendWhatsappInbox, isCorretorLike } from '../common/utils/roles';
import { hasUserAction } from '../common/utils/user-permissions';
import { CatalogService } from '../catalog/catalog.service';
import { TeamScopeService } from '../equipes/team-scope.service';
import { whereNotRetrabalho } from '../equipes/lead-retrabalho.where';
import { AnaliseService } from '../analise/analise.service';
import { FunisService } from '../funis/funis.service';
import {
  forwardStageHops,
  hopAutoTexto,
} from '../triagem/stage-hops';
import { LeadMonitoramentoService } from './monitoramento/lead-monitoramento.service';
import { hydrateLeadAquisicao, leadSelect, LeadEntity } from './lead-select';
import { CreateLeadDto } from './dto/create-lead.dto';
import { UpdateLeadDto } from './dto/update-lead.dto';
import {
  CreateLeadInteresseDto,
  UpdateLeadInteresseDto,
} from './dto/lead-interesse.dto';
import { QueryLeadsDto } from './dto/query-leads.dto';
import { CheckImportLeadsDto, ImportLeadsDto } from './dto/import-leads.dto';
import { AdiarPrazoDto } from './dto/adiar-prazo.dto';
import type { LeadMonitoramento } from './monitoramento/lead-monitoramento.types';
import {
  DistribuirCorretoresDto,
  DistribuirEquipesDto,
} from './dto/distribuir-leads.dto';
import { sanitizeConjuge } from './lead-conjuge';
import { sanitizeProspeccao } from './lead-prospeccao';
import { LeadNotifyService } from '../lead-notify/lead-notify.service';
import { LeadFilaService } from './lead-fila.service';
import {
  dadosAposRedistribuir,
  isOrigemRetrabalho,
} from './retrabalho-tag';
import {
  acaoDistribuicao,
  registrarAtribuicoes,
} from './lead-atribuicao-historico';
import {
  excludeVendaOuVgvWhere,
  LEAD_VENDA_OU_VGV_MESSAGE,
  leadImpedeRedistribuicao,
} from './lead-redistribuicao.util';
import { rendaComparavelDoLead } from './lead-renda-compativel';
import type { LeadNotifySnapshot } from '../lead-notify/lead-notify.messages';
import { PresenceService } from '../presence/presence.service';
import {
  OzapApiClient,
  OzapApiError,
  type OzapChatMessage,
} from '../ozap/ozap-api.client';

/** Chave de duplicidade. +55 vira número nacional; outro país guarda o E.164 inteiro. */
function nationalPhoneKey(value: string): string {
  const trimmed = value.trim();
  let digits = trimmed.replace(/\D/g, '');
  const brasil =
    digits.startsWith('55') && (digits.length === 12 || digits.length === 13);
  if (trimmed.startsWith('+')) {
    if (brasil) return digits.slice(2, 13);
    return digits.slice(0, 15);
  }
  if (digits.startsWith('55') && digits.length >= 12) {
    digits = digits.slice(2);
  }
  return digits.slice(0, 11);
}

function isSyntheticEmail(email: string | null | undefined): boolean {
  const n = (email ?? '').trim().toLowerCase();
  return (
    !n ||
    n.endsWith('@sem-email.local') ||
    n.endsWith('@pendente.local') ||
    n.endsWith('@sememail.local')
  );
}

export type LeadWithDocStatus = LeadEntity & {
  documentacaoStatus1: string | null;
  documentacaoStatus2: string | null;
  documentacaoVgv: number | null;
  podeRedistribuir: boolean;
};

export type LeadWithMonitoramento = LeadWithDocStatus & {
  monitoramento: LeadMonitoramento;
};

export interface PaginatedLeads {
  data: Array<LeadWithDocStatus & { monitoramento?: LeadMonitoramento }>;
  meta: { total: number; page: number; limit: number; totalPages: number };
}

/** Expõe Status 1/2 e VGV da ficha mais recente no root do lead. */
function withDocumentacaoStatus<T extends LeadEntity>(
  lead: T,
  bloqueadosSlugs: readonly string[] = [],
): T & {
  documentacaoStatus1: string | null;
  documentacaoStatus2: string | null;
  documentacaoVgv: number | null;
  podeRedistribuir: boolean;
} {
  const latest = lead.documentacoes?.[0];
  return {
    ...lead,
    documentacaoStatus1: latest?.status1 ?? null,
    documentacaoStatus2: latest?.status2 ?? null,
    documentacaoVgv: latest?.vgv ?? null,
    podeRedistribuir: !leadImpedeRedistribuicao({
      stage: lead.stage,
      bloqueadosSlugs,
      temAgendamentoAberto: (lead.agendamentos?.length ?? 0) > 0,
    }),
  };
}

/** Aceita ISO ou YYYY-MM-DD para cadastro retroativo. */
function parseOptionalCreatedAt(value?: string | null): Date | null {
  if (value === undefined || value === null || value === '') return null;
  const raw = value.trim();
  const date =
    /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T12:00:00.000Z`) : new Date(raw);
  if (Number.isNaN(date.getTime())) {
    throw new BadRequestException('Data de cadastro inválida.');
  }
  return date;
}

function classificarCampanhaLead(
  origem: string | null | undefined,
  meta: {
    campaignId: string | null;
    campaignName: string | null;
    formName?: string | null;
  } | null,
) {
  const form = meta?.formName?.trim();
  if (form) {
    return {
      chave: `meta:form:${form.toLowerCase()}`,
      nome: form,
      canal: 'meta',
    };
  }
  const id = meta?.campaignId?.trim();
  const nome = meta?.campaignName?.trim();
  if (id || nome) {
    return {
      chave: id ? `meta:${id}` : `meta:nome:${(nome ?? '').toLowerCase()}`,
      nome: nome || id || 'Meta',
      canal: 'meta',
    };
  }
  const texto = (origem ?? '').toLowerCase();
  if (texto.includes('mcmv') && texto.includes('olx')) {
    return { chave: 'olx:mcmv', nome: 'MCMV OLX', canal: 'olx' };
  }
  if (texto.includes('olx')) {
    return { chave: 'olx:grupo', nome: 'Grupo OLX', canal: 'olx' };
  }
  return { chave: 'outro', nome: 'Outros canais', canal: 'outro' };
}

@Injectable()
export class LeadsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CatalogService,
    private readonly teamScope: TeamScopeService,
    private readonly analiseService: AnaliseService,
    private readonly funis: FunisService,
    private readonly monitoramento: LeadMonitoramentoService,
    private readonly leadNotify: LeadNotifyService,
    private readonly presence: PresenceService,
    private readonly ozapApi: OzapApiClient,
    private readonly fila: LeadFilaService,
    @Optional() private readonly webhooks?: import('../api-v1/webhooks/webhooks.service').WebhookEventosService,
  ) {}

  async create(
    dto: CreateLeadDto,
    requester: AuthenticatedUser,
  ): Promise<LeadEntity> {
    const tenantId = requireTenantId(requester);

    // Corretor só cria leads para si; admin/gerente atribuem corretor e/ou equipe.
    let assignment = await this.resolveAssignment(
      { corretorId: dto.corretorId, equipeId: dto.equipeId },
      requester,
      tenantId,
    );
    // Lead criado pelo gerente sem responsável fica no pool da equipe dele,
    // para continuar visível na etapa inicial do funil.
    if (
      requester.role === Role.gerente &&
      !assignment.corretorId &&
      !assignment.equipeId
    ) {
      const equipe = await this.prisma.equipe.findFirst({
        where: {
          tenantId,
          gerenteId: requester.id,
          status: UserStatus.ativo,
        },
        select: { id: true },
      });
      if (equipe) {
        assignment = { corretorId: null, equipeId: equipe.id };
      }
    }

    const placement = await this.funis.comercialPlacement(tenantId);
    const stage = dto.stage ?? placement.stage;
    await this.ensureStageIsValid(tenantId, stage, placement.funilId);

    const telefone = dto.telefone.trim();
    await this.assertTelefoneDisponivel(tenantId, telefone);
    const phoneDigits = telefone.replace(/\D/g, "");
    const emailRaw = dto.email?.trim().toLowerCase() || "";
    const email =
      emailRaw ||
      `contato.${phoneDigits || Date.now()}@sem-email.local`;

    const createdAt = parseOptionalCreatedAt(dto.createdAt);
    const timing = await this.monitoramento.stageChangeData(
      tenantId,
      stage,
      createdAt ?? new Date(),
      placement.funilId,
    );
    const prospeccao = sanitizeProspeccao(dto.prospeccao);

    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.lead.create({
      data: {
        tenantId,
        tipo: dto.tipo === 'cliente' ? ContatoTipo.cliente : ContatoTipo.lead,
        nome: dto.nome.trim(),
        telefone,
        email,
        origem: dto.origem?.trim() || '',
        interesse: dto.interesse,
        categoria: dto.categoria || null,
        cidade: dto.cidade.trim(),
        bairro: dto.bairro.trim(),
        stage,
        funilId: placement.funilId,
        prioridade: dto.prioridade ?? 'Média',
        renda: dto.renda ?? null,
        tipoRenda: dto.tipoRenda?.trim() || null,
        estadoCivil: dto.estadoCivil?.trim() || null,
        cpf: dto.cpf?.trim() || null,
        rg: dto.rg?.trim() || null,
        endereco: dto.endereco?.trim() || null,
        cep: dto.cep?.trim() || null,
        orcamentoMax: dto.orcamentoMax ?? null,
        quartosMin: dto.quartosMin ?? null,
        vagasMin: dto.vagasMin ?? null,
        ...(prospeccao !== undefined ? { prospeccao } : {}),
        tags: dto.tags ?? [],
        corretorId: assignment.corretorId,
        equipeId: assignment.equipeId,
        ...(createdAt ? { createdAt } : {}),
        ...timing,
      },
      select: leadSelect,
    });
      if (row.tipo === ContatoTipo.lead) {
        await this.webhooks?.gravar(tx, {
          tenantId,
          nome: 'lead.created',
          resourceId: row.id,
          resourceType: 'lead',
          occurredAt: row.createdAt,
        });
      }
      return row;
    });
    await registrarAtribuicoes(this.prisma, [
      {
        tenantId,
        leadId: created.id,
        acao: LeadAtribuicaoAcao.entrada,
        actorId: requester.id,
        toCorretorId: assignment.corretorId,
        toEquipeId: assignment.equipeId,
      },
    ]);
    await this.seedInteresses(
      created.id,
      tenantId,
      dto.empreendimentoIds,
      dto.imovelIds,
      assignment.corretorId,
    );
    let saved = created;
    const filaPodeAssumir =
      !assignment.corretorId &&
      created.tipo === ContatoTipo.lead &&
      !(requester.role === Role.gerente && assignment.equipeId);
    if (filaPodeAssumir) {
      const fila = await this.fila.atribuirNovoLead({
        tenantId,
        leadId: created.id,
        origem: created.origem,
      });
      if (fila.assigned) {
        const fresh = await this.prisma.lead.findUnique({
          where: { id: created.id },
          select: leadSelect,
        });
        if (fresh) saved = fresh;
      }
    }
    void this.leadNotify.notifyNewLead({
      tenantId,
      lead: this.notifySnapshot(saved),
      actorUserId: requester.id,
    });
    return this.decorateOne(saved, requester);
  }

  async importMany(dto: ImportLeadsDto, requester: AuthenticatedUser) {
    if (
      requester.role === Role.analista &&
      !hasUserAction(requester.role, requester.permissions, 'leads.create')
    ) {
      throw new ForbiddenException('Analistas não podem importar contatos.');
    }

    const tenantId = requireTenantId(requester);
    const placement = await this.funis.comercialPlacement(tenantId);
    const defaultStage = placement.stage;
    await this.ensureStageIsValid(tenantId, defaultStage, placement.funilId);
    const tipo =
      dto.tipo === 'cliente' ? ContatoTipo.cliente : ContatoTipo.lead;
    const importTiming = await this.monitoramento.stageChangeData(
      tenantId,
      defaultStage,
      new Date(),
      placement.funilId,
    );
    const origemByLabel = await this.catalog.ensureOrigensForImport(
      tenantId,
      dto.leads.map(
        (item) => (item.origem?.trim() || 'Importação').slice(0, 60),
      ),
    );

    const kindLabel = tipo === ContatoTipo.cliente ? 'cliente' : 'lead';
    const existing = await this.loadImportExistingIndex(tenantId, tipo);

    const created: LeadEntity[] = [];
    const errors: Array<{ index: number; nome: string; message: string }> = [];
    const seenPhones = new Set<string>(existing.phone.keys());
    const seenEmails = new Set<string>(existing.email.keys());

    for (let index = 0; index < dto.leads.length; index++) {
      const item = dto.leads[index];
      const phoneKey = nationalPhoneKey(item.telefone);
      const emailKey = item.email?.trim().toLowerCase() || '';
      if (phoneKey && existing.phone.has(phoneKey)) {
        const nomeExistente = existing.phone.get(phoneKey) ?? '';
        errors.push({
          index,
          nome: item.nome,
          message: `Já existe um ${kindLabel} na base com este telefone${
            nomeExistente ? ` (${nomeExistente})` : ''
          }.`,
        });
        continue;
      }
      if (phoneKey && seenPhones.has(phoneKey)) {
        errors.push({
          index,
          nome: item.nome,
          message: 'Telefone repetido nesta importação.',
        });
        continue;
      }
      if (emailKey && !isSyntheticEmail(emailKey) && existing.email.has(emailKey)) {
        const nomeExistente = existing.email.get(emailKey) ?? '';
        errors.push({
          index,
          nome: item.nome,
          message: `Já existe um ${kindLabel} na base com este e-mail${
            nomeExistente ? ` (${nomeExistente})` : ''
          }.`,
        });
        continue;
      }
      if (emailKey && !isSyntheticEmail(emailKey) && seenEmails.has(emailKey)) {
        errors.push({
          index,
          nome: item.nome,
          message: 'E-mail repetido nesta importação.',
        });
        continue;
      }
      if (phoneKey) seenPhones.add(phoneKey);
      if (emailKey && !isSyntheticEmail(emailKey)) seenEmails.add(emailKey);

      try {
        /**
         * Importação de leads começa sem dono (pool).
         * Clientes vão para a carteira de quem importa (ou corretor explícito).
         */
        let corretorId: string | null = null;
        if (item.corretorId) {
          await this.ensureCorretorAssignable(item.corretorId, requester);
          corretorId = item.corretorId;
        } else if (this.isCorretor(requester)) {
          corretorId = requester.id;
        } else if (
          tipo === ContatoTipo.cliente &&
          (requester.role === Role.admin || requester.role === Role.gerente)
        ) {
          corretorId = requester.id;
        }

        const digits = item.telefone.replace(/\D/g, '');
        const email =
          item.email?.trim().toLowerCase() ||
          `import.${digits || index}@sem-email.local`;
        const origemRaw = (item.origem?.trim() || 'Importação').slice(0, 60);
        const prospeccao = sanitizeProspeccao(item.prospeccao);

        const lead = await this.prisma.lead.create({
          data: {
            tenantId,
            tipo,
            nome: item.nome.trim(),
            telefone: item.telefone.trim(),
            email,
            origem: origemByLabel.get(origemRaw) ?? origemRaw,
            interesse: item.interesse ?? 'Comprar',
            categoria: item.categoria || null,
            cidade: (item.cidade?.trim() || 'Não informado').slice(0, 80),
            bairro: (item.bairro?.trim() || 'Não informado').slice(0, 80),
            stage: defaultStage,
            funilId: placement.funilId,
            prioridade: item.prioridade ?? 'Média',
            renda: item.renda ?? null,
            tipoRenda: item.tipoRenda?.trim() || null,
            estadoCivil: item.estadoCivil?.trim() || null,
            ...(prospeccao !== undefined ? { prospeccao } : {}),
            tags: ['Importação'],
            corretorId,
            ...importTiming,
          },
          select: leadSelect,
        });
        await registrarAtribuicoes(this.prisma, [
          {
            tenantId,
            leadId: lead.id,
            acao: LeadAtribuicaoAcao.entrada,
            actorId: requester.id,
            toCorretorId: corretorId,
          },
        ]);
        created.push(lead);
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : 'Falha ao importar este registro.';
        errors.push({
          index,
          nome: item.nome,
          message,
        });
      }
    }

    return {
      ok: true,
      total: dto.leads.length,
      created: created.length,
      failed: errors.length,
      leads: created,
      errors,
    };
  }

  /** Resumo para o diálogo de distribuição (pool do admin → equipes e/ou corretores). */
  async distribuirResumo(requester: AuthenticatedUser) {
    const tenantId = requireTenantId(requester);

    if (
      requester.role !== Role.admin &&
      requester.role !== Role.gerente
    ) {
      throw new ForbiddenException(
        'Somente admin e gerente podem distribuir leads.',
      );
    }

    const poolWhere = await this.poolAdminWhere(tenantId);
    const escopoGerente =
      requester.role === Role.gerente
        ? await this.teamScope.getVisibleCorretorIds(requester)
        : null;
    const [disponiveis, poolCampanhas, equipes, corretores] = await Promise.all([
      this.prisma.lead.count({ where: poolWhere }),
      this.prisma.lead.findMany({
        where: poolWhere,
        select: {
          origem: true,
          metaLink: { select: { campaignId: true, campaignName: true, formName: true } },
        },
      }),
      this.prisma.equipe.findMany({
        where: {
          tenantId,
          ...(requester.role === Role.gerente
            ? { gerenteId: requester.id }
            : {}),
        },
        select: {
          id: true,
          name: true,
          status: true,
          gerente: { select: { id: true, name: true } },
          membros: {
            where: {
              role: { in: [Role.corretor, Role.treinee] },
              status: UserStatus.ativo,
            },
            select: { id: true },
          },
        },
        orderBy: { name: 'asc' },
      }),
      this.prisma.user.findMany({
        where: {
          tenantId,
          role: { in: [Role.corretor, Role.treinee, Role.gerente] },
          status: UserStatus.ativo,
          ...(escopoGerente ? { id: { in: escopoGerente } } : {}),
        },
        select: {
          id: true,
          name: true,
          role: true,
          equipe: { select: { id: true, name: true } },
          equipeGerenciada: { select: { id: true, name: true } },
        },
        orderBy: { name: 'asc' },
      }),
    ]);

    const onlineIds = new Set(
      await this.presence.listOnlineUserIds(
        tenantId,
        corretores.map((c) => c.id),
      ),
    );

    const campanhasMap = new Map<
      string,
      { chave: string; nome: string; canal: string; leads: number }
    >();
    for (const lead of poolCampanhas) {
      const canal = classificarCampanhaLead(lead.origem, lead.metaLink);
      const atual = campanhasMap.get(canal.chave) ?? { ...canal, leads: 0 };
      atual.leads += 1;
      campanhasMap.set(canal.chave, atual);
    }

    return {
      disponiveis,
      campanhas: [...campanhasMap.values()].sort((a, b) => b.leads - a.leads),
      equipes: equipes.map((e) => ({
        equipeId: e.id,
        nome: e.name,
        gerente: e.gerente.name,
        corretores: e.membros.length,
        status: e.status,
      })),
      corretores: corretores.map((c) => ({
        id: c.id,
        nome: c.name,
        equipeNome: c.equipe?.name ?? c.equipeGerenciada?.name ?? null,
        gerente: c.role === Role.gerente,
        online: onlineIds.has(c.id),
      })),
    };
  }

  /**
   * Recebidos: leads criados no intervalo (inclui os que depois foram perdidos).
   * Distribuídos: leads atribuídos a um corretor nesse intervalo.
   */
  async indicadoresPeriodo(
    requester: AuthenticatedUser,
    inicio: string,
    fim: string,
  ) {
    const tenantId = requireTenantId(requester);
    if (requester.role !== Role.admin && requester.role !== Role.gerente) {
      throw new ForbiddenException(
        'Somente admin e gerente acompanham esses indicadores.',
      );
    }
    const start = new Date(inicio);
    const end = new Date(fim);
    if (
      Number.isNaN(start.getTime()) ||
      Number.isNaN(end.getTime()) ||
      start > end
    ) {
      throw new BadRequestException('Período inválido.');
    }

    const [recebidos, perdas, distribuidos] = await Promise.all([
      this.prisma.lead.count({
        where: {
          tenantId,
          tipo: ContatoTipo.lead,
          createdAt: { gte: start, lte: end },
        },
      }),
      this.prisma.lead.count({
        where: {
          tenantId,
          tipo: ContatoTipo.lead,
          perdidoAt: { gte: start, lte: end },
        },
      }),
      this.prisma.leadReatribuicao.findMany({
        where: {
          tenantId,
          toCorretorId: { not: null },
          createdAt: { gte: start, lte: end },
          acao: {
            in: [
              LeadAtribuicaoAcao.entrada,
              LeadAtribuicaoAcao.distribuicao,
              LeadAtribuicaoAcao.reatribuicao,
              LeadAtribuicaoAcao.roleta,
              LeadAtribuicaoAcao.redistribuicao,
              LeadAtribuicaoAcao.caca,
            ],
          },
          lead: { tipo: ContatoTipo.lead },
        },
        distinct: ['leadId'],
        select: { leadId: true },
      }),
    ]);

    return { recebidos, distribuidos: distribuidos.length, perdas };
  }

  /** Admin/gerente: aloca leads sem dono (pool do admin) para o pool das equipes. */
  async distribuirEquipes(
    dto: DistribuirEquipesDto,
    requester: AuthenticatedUser,
  ) {
    if (
      requester.role !== Role.admin &&
      requester.role !== Role.gerente
    ) {
      throw new ForbiddenException(
        'Somente admin ou gerente distribuem entre equipes.',
      );
    }
    const tenantId = requireTenantId(requester);
    const totalPedido = dto.alocacoes.reduce((s, a) => s + a.quantidade, 0);
    if (totalPedido <= 0) {
      throw new BadRequestException('Informe ao menos 1 lead para distribuir.');
    }

    const equipeIds = dto.alocacoes.map((a) => a.equipeId);
    const equipes = await this.prisma.equipe.findMany({
      where: {
        tenantId,
        id: { in: equipeIds },
      },
      select: { id: true, name: true, gerenteId: true },
    });
    if (equipes.length !== new Set(equipeIds).size) {
      throw new BadRequestException('Uma ou mais equipes são inválidas.');
    }
    if (
      requester.role === Role.gerente &&
      equipes.some((equipe) => equipe.gerenteId !== requester.id)
    ) {
      throw new ForbiddenException(
        'Você só pode distribuir leads para a sua equipe.',
      );
    }

    const usaCampanha = dto.alocacoes.some((item) => item.porCampanha?.length);
    const leads = await this.prisma.lead.findMany({
      where: await this.poolAdminWhere(tenantId),
      select: {
        id: true,
        origem: true,
        origemAtrasoLiberacao: true,
        corretorId: true,
        equipeId: true,
        metaLink: { select: { campaignId: true, campaignName: true, formName: true } },
      },
      orderBy: { createdAt: 'asc' },
      ...(usaCampanha ? {} : { take: totalPedido }),
    });

    if (!usaCampanha && leads.length < totalPedido) {
      throw new BadRequestException(
        `Há apenas ${leads.length} lead(s) disponíveis para distribuir (pedido: ${totalPedido}).`,
      );
    }

    let offset = 0;
    const usados = new Set<string>();
    const resultado: Array<{
      equipeId: string;
      nome: string;
      quantidade: number;
      gerenteId: string;
      primeiroLeadId: string | null;
    }> = [];

    await this.prisma.$transaction(async (tx) => {
      for (const aloc of dto.alocacoes) {
        if (aloc.quantidade <= 0) continue;
        const slice = aloc.porCampanha?.length
          ? aloc.porCampanha.flatMap((parte) => {
              if (parte.quantidade <= 0) return [];
              const compativeis = leads.filter((lead) => {
                if (usados.has(lead.id)) return false;
                return (
                  classificarCampanhaLead(lead.origem, lead.metaLink).chave ===
                  parte.chave
                );
              });
              if (compativeis.length < parte.quantidade) {
                throw new BadRequestException(
                  `A campanha não tem ${parte.quantidade} lead(s) livres. Há ${compativeis.length}.`,
                );
              }
              const escolhidos = compativeis.slice(0, parte.quantidade);
              escolhidos.forEach((lead) => usados.add(lead.id));
              return escolhidos;
            })
          : leads.slice(offset, offset + aloc.quantidade);
        if (!aloc.porCampanha?.length) offset += aloc.quantidade;
        const retrabalhoIds = slice
          .filter((l) => isOrigemRetrabalho(l.origemAtrasoLiberacao))
          .map((l) => l.id);
        const outrosIds = slice
          .filter((l) => !isOrigemRetrabalho(l.origemAtrasoLiberacao))
          .map((l) => l.id);
        if (retrabalhoIds.length > 0) {
          await tx.lead.updateMany({
            where: { id: { in: retrabalhoIds } },
            data: {
              equipeId: aloc.equipeId,
              ...dadosAposRedistribuir({ retrabalho: true }),
            },
          });
        }
        if (outrosIds.length > 0) {
          await tx.lead.updateMany({
            where: { id: { in: outrosIds } },
            data: {
              equipeId: aloc.equipeId,
              ...dadosAposRedistribuir({ retrabalho: false }),
            },
          });
        }
        await registrarAtribuicoes(
          tx,
          slice.map((lead) => ({
            tenantId,
            leadId: lead.id,
            acao:
              lead.equipeId && lead.equipeId !== aloc.equipeId
                ? LeadAtribuicaoAcao.troca_equipe
                : LeadAtribuicaoAcao.distribuicao,
            actorId: requester.id,
            fromCorretorId: lead.corretorId,
            toCorretorId: lead.corretorId,
            fromEquipeId: lead.equipeId,
            toEquipeId: aloc.equipeId,
          })),
        );
        const eq = equipes.find((e) => e.id === aloc.equipeId)!;
        resultado.push({
          equipeId: eq.id,
          nome: eq.name,
          quantidade: slice.length,
          gerenteId: eq.gerenteId,
          primeiroLeadId: slice[0]?.id ?? null,
        });
      }
    });

    for (const item of resultado) {
      void this.leadNotify.notifyTeamPool({
        tenantId,
        gerenteId: item.gerenteId,
        quantidade: item.quantidade,
        equipeNome: item.nome,
        leadId: item.primeiroLeadId,
        actorUserId: requester.id,
      });
    }

    return {
      ok: true,
      total: totalPedido,
      alocacoes: resultado.map(
        ({ gerenteId: _gerenteId, primeiroLeadId: _leadId, ...rest }) => rest,
      ),
    };
  }

  /**
   * Admin/gerente: pool do admin → corretores.
   * Com `alocacoes`: quantidades explícitas por corretor.
   * Sem `alocacoes`: round-robin com `porCorretor` entre todos os ativos.
   */
  async distribuirCorretores(
    dto: DistribuirCorretoresDto,
    requester: AuthenticatedUser,
  ) {
    if (
      requester.role !== Role.gerente &&
      requester.role !== Role.admin
    ) {
      throw new ForbiddenException(
        'Somente admin ou gerente podem distribuir leads aos corretores.',
      );
    }
    const tenantId = requireTenantId(requester);
    const leadWhere = await this.poolAdminWhere(tenantId);
    const selecionados = [...new Set(dto.leadIds ?? [])];

    if (dto.alocacoes?.length) {
      const totalPedido = dto.alocacoes.reduce((s, a) => s + a.quantidade, 0);
      if (totalPedido <= 0) {
        throw new BadRequestException(
          'Informe ao menos 1 lead para distribuir.',
        );
      }
      if (selecionados.length > 0 && selecionados.length !== totalPedido) {
        throw new BadRequestException(
          `Selecione ${totalPedido} lead(s) ou ajuste as quantidades dos corretores.`,
        );
      }

      const corretorIds = dto.alocacoes.map((a) => a.corretorId);
      const visiveis = await this.teamScope.getVisibleCorretorIds(requester);
      const corretores = await this.prisma.user.findMany({
        where: {
          tenantId,
          id: {
            in: visiveis
              ? corretorIds.filter((id) => visiveis.includes(id))
              : corretorIds,
          },
          role: { in: [Role.corretor, Role.treinee, Role.gerente] },
          status: UserStatus.ativo,
        },
        select: {
          id: true,
          name: true,
          equipeId: true,
          equipeGerenciada: { select: { id: true } },
        },
      });
      if (corretores.length !== new Set(corretorIds).size) {
        throw new BadRequestException(
          visiveis
            ? 'Você só pode distribuir leads para a sua equipe.'
            : 'Um ou mais corretores são inválidos ou inativos.',
        );
      }

      const usaCampanha = dto.alocacoes.some((item) => item.porCampanha?.length);
      const leads = await this.leadsParaDistribuir(
        tenantId,
        leadWhere,
        selecionados,
        usaCampanha ? undefined : totalPedido,
      );
      if (!usaCampanha && leads.length < totalPedido) {
        throw new BadRequestException(
          `Há apenas ${leads.length} lead(s) disponíveis para distribuir (pedido: ${totalPedido}).`,
        );
      }

      let offset = 0;
      const usados = new Set<string>();
      const resultado: Array<{
        corretorId: string;
        nome: string;
        quantidade: number;
        primeiroLeadId: string | null;
        leadIds: string[];
      }> = [];
      const byId = new Map(corretores.map((c) => [c.id, c]));

      await this.prisma.$transaction(async (tx) => {
        for (const aloc of dto.alocacoes!) {
          if (aloc.quantidade <= 0) continue;
          const slice = aloc.porCampanha?.length
            ? aloc.porCampanha.flatMap((parte) => {
                if (parte.quantidade <= 0) return [];
                const compativeis = leads.filter((lead) => {
                  if (usados.has(lead.id)) return false;
                  return (
                    classificarCampanhaLead(lead.origem, lead.metaLink).chave ===
                    parte.chave
                  );
                });
                if (compativeis.length < parte.quantidade) {
                  throw new BadRequestException(
                    `A campanha não tem ${parte.quantidade} lead(s) livres. Há ${compativeis.length}.`,
                  );
                }
                const escolhidos = compativeis.slice(0, parte.quantidade);
                escolhidos.forEach((lead) => usados.add(lead.id));
                return escolhidos;
              })
            : leads.slice(offset, offset + aloc.quantidade);
          if (!aloc.porCampanha?.length) offset += aloc.quantidade;
          const corretor = byId.get(aloc.corretorId)!;
          const ids = slice.map((lead) => lead.id);
          if (ids.length !== aloc.quantidade) {
            throw new BadRequestException(
              'A quantidade distribuída não confere com o pedido.',
            );
          }
          const owner = {
            corretorId: corretor.id,
            equipeId: corretor.equipeId ?? corretor.equipeGerenciada?.id ?? null,
          };
          const limite = {
            tenantId,
            id: { in: ids },
            perdidoAt: null,
            ...(selecionados.length === 0 ? { corretorId: null as null } : {}),
          };
          const retrabalhoIds = slice
            .filter((lead) => isOrigemRetrabalho(lead.origemAtrasoLiberacao))
            .map((lead) => lead.id);
          const outrosIds = ids.filter((id) => !retrabalhoIds.includes(id));
          let updated = 0;
          if (retrabalhoIds.length > 0) {
            const result = await tx.lead.updateMany({
              where: { ...limite, id: { in: retrabalhoIds } },
              data: {
                ...owner,
                ...dadosAposRedistribuir({
                  retrabalho: true,
                  resetPrazo: true,
                }),
              },
            });
            updated += result.count;
          }
          if (outrosIds.length > 0) {
            const result = await tx.lead.updateMany({
              where: { ...limite, id: { in: outrosIds } },
              data: {
                ...owner,
                ...dadosAposRedistribuir({
                  retrabalho: false,
                  resetPrazo: true,
                }),
              },
            });
            updated += result.count;
          }
          if (updated !== ids.length) {
            throw new BadRequestException(
              'A distribuição passou do número pedido. Nada foi gravado.',
            );
          }
          await registrarAtribuicoes(
            tx,
            slice.map((lead) => ({
              tenantId,
              leadId: lead.id,
              acao: acaoDistribuicao(lead, corretor.id, corretor.equipeId),
              actorId: requester.id,
              fromCorretorId: lead.corretorId,
              toCorretorId: corretor.id,
              fromEquipeId: lead.equipeId,
              toEquipeId: owner.equipeId,
            })),
          );
          resultado.push({
            corretorId: corretor.id,
            nome: corretor.name,
            quantidade: slice.length,
            primeiroLeadId: slice[0]?.id ?? null,
            leadIds: slice.map((lead) => lead.id),
          });
        }
      });

      this.notifyDistribuicaoCorretores(tenantId, requester.id, resultado);

      return {
        ok: true,
        total: totalPedido,
        porCorretor: null,
        distribuicao: resultado.map(({ primeiroLeadId: _id, leadIds: _ids, ...rest }) => rest),
      };
    }

    const porCorretor = dto.porCorretor ?? 1;
    const visiveis = await this.teamScope.getVisibleCorretorIds(requester);
    const corretores = await this.prisma.user.findMany({
      where: {
        tenantId,
        role: { in: [Role.corretor, Role.treinee, Role.gerente] },
        status: UserStatus.ativo,
        ...(visiveis ? { id: { in: visiveis } } : {}),
      },
      select: {
        id: true,
        name: true,
        equipeId: true,
        equipeGerenciada: { select: { id: true } },
      },
      orderBy: { name: 'asc' },
    });

    if (corretores.length === 0) {
      throw new BadRequestException(
        'Não há corretores ativos para receber leads.',
      );
    }

    const leads = await this.leadsParaDistribuir(
      tenantId,
      leadWhere,
      selecionados,
    );

    if (leads.length === 0) {
      throw new BadRequestException(
        'Não há leads sem dono para distribuir.',
      );
    }

    const counts = new Map(corretores.map((c) => [c.id, 0]));
    const firstLead = new Map<string, string>();
    const leadIdsPorCorretor = new Map<string, string[]>();
    const assignments: Array<{
      leadId: string;
      corretorId: string;
      equipeId: string | null;
      retrabalho: boolean;
    }> = [];

    // Uma rodada só: cada corretor recebe no máximo `porCorretor`.
    // O restante do pool fica sem dono para a próxima distribuição.
    const lote = leads.slice(0, porCorretor * corretores.length);
    lote.forEach((lead, index) => {
      const corretor = corretores[index % corretores.length]!;
      assignments.push({
        leadId: lead.id,
        corretorId: corretor.id,
        equipeId: corretor.equipeId ?? corretor.equipeGerenciada?.id ?? null,
        retrabalho: isOrigemRetrabalho(lead.origemAtrasoLiberacao),
      });
      counts.set(corretor.id, (counts.get(corretor.id) ?? 0) + 1);
      if (!firstLead.has(corretor.id)) firstLead.set(corretor.id, lead.id);
      const ids = leadIdsPorCorretor.get(corretor.id) ?? [];
      ids.push(lead.id);
      leadIdsPorCorretor.set(corretor.id, ids);
    });

    const leadAntes = new Map(leads.map((lead) => [lead.id, lead]));
    await this.prisma.$transaction([
      ...assignments.map((a) =>
        this.prisma.lead.update({
          where: { id: a.leadId },
          data: {
            corretorId: a.corretorId,
            equipeId: a.equipeId,
            ...dadosAposRedistribuir({
              retrabalho: a.retrabalho,
              resetPrazo: true,
            }),
          },
        }),
      ),
      this.prisma.leadReatribuicao.createMany({
        data: assignments.map((a) => {
          const antes = leadAntes.get(a.leadId);
          return {
            tenantId,
            leadId: a.leadId,
            acao: acaoDistribuicao(
              antes ?? { corretorId: null, equipeId: null },
              a.corretorId,
              a.equipeId,
            ),
            actorId: requester.id,
            fromCorretorId: antes?.corretorId ?? null,
            toCorretorId: a.corretorId,
            fromEquipeId: antes?.equipeId ?? null,
            toEquipeId: a.equipeId,
            origem: TriagemOrigem.manual,
          };
        }),
      }),
    ]);

    this.notifyDistribuicaoCorretores(
      tenantId,
      requester.id,
      corretores.map((c) => ({
        corretorId: c.id,
        quantidade: counts.get(c.id) ?? 0,
        primeiroLeadId: firstLead.get(c.id) ?? null,
        leadIds: leadIdsPorCorretor.get(c.id) ?? [],
      })),
    );

    return {
      ok: true,
      total: assignments.length,
      porCorretor,
      distribuicao: corretores.map((c) => ({
        corretorId: c.id,
        nome: c.name,
        quantidade: counts.get(c.id) ?? 0,
      })),
    };
  }

  async desvincularCorretores(ids: string[], requester: AuthenticatedUser) {
    if (requester.role !== Role.admin && requester.role !== Role.gerente) {
      throw new ForbiddenException(
        'Somente admin ou gerente podem desvincular o corretor.',
      );
    }
    const tenantId = requireTenantId(requester);
    const scope = await this.teamScope.leadScope(requester);
    const bloqueadosSlugs = (
      await this.monitoramento.loadFunilContext(tenantId)
    ).redistribuicaoBloqueadaSlugs ?? [];
    const leads = await this.prisma.lead.findMany({
      where: {
        AND: [
          scope,
          {
            id: { in: ids },
            tipo: ContatoTipo.lead,
            perdidoAt: null,
          },
        ],
      },
      select: {
        id: true,
        stage: true,
        corretorId: true,
        equipeId: true,
        agendamentos: {
          where: {
            status: AgendamentoStatus.agendado,
            tipo: { not: AgendamentoTipo.bloqueio },
          },
          select: { id: true },
          take: 1,
        },
      },
    });
    const eligible = leads.filter(
      (lead) =>
        Boolean(lead.corretorId) &&
        !leadImpedeRedistribuicao({
          stage: lead.stage,
          bloqueadosSlugs,
          temAgendamentoAberto: lead.agendamentos.length > 0,
        }),
    );
    const skipped = ids.length - eligible.length;
    if (eligible.length === 0) {
      return { updated: 0, skipped };
    }
    const eligibleIds = eligible.map((lead) => lead.id);
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.lead.updateMany({
        where: { tenantId, id: { in: eligibleIds }, perdidoAt: null },
        data: {
          corretorId: null,
          filaDistribuidoAt: null,
          prazoDueAt: null,
          alertaProximoAt: null,
          lastMovementAt: now,
        },
      }),
      this.prisma.leadReatribuicao.createMany({
        data: eligible.map((lead) => ({
          tenantId,
          leadId: lead.id,
          acao: LeadAtribuicaoAcao.desvinculo,
          actorId: requester.id,
          fromCorretorId: lead.corretorId,
          toCorretorId: null,
          fromEquipeId: lead.equipeId,
          toEquipeId: lead.equipeId,
          origem: TriagemOrigem.manual,
        })),
      }),
      this.prisma.triagemEvent.createMany({
        data: eligible.map((lead) => ({
          leadId: lead.id,
          autorId: requester.id,
          texto: `${requester.name} desvinculou o corretor do lead.`,
          origem: TriagemOrigem.manual,
        })),
      }),
    ]);
    return { updated: eligible.length, skipped };
  }

  async findAll(
    query: QueryLeadsDto,
    requester: AuthenticatedUser,
  ): Promise<PaginatedLeads> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;

    const search = query.search?.trim();
    const searchDigits = search?.replace(/\D/g, '') ?? '';

    let phoneMatchIds: string[] = [];
    if (searchDigits.length >= 3) {
      const rows = await this.prisma.$queryRaw<{ id: string }[]>`
        SELECT id FROM leads
        WHERE "tenantId" = ${requireTenantId(requester)}
          AND regexp_replace(telefone, '[^0-9]', '', 'g')
          LIKE ${`%${searchDigits}%`}
      `;
      phoneMatchIds = rows.map((r) => r.id);
    }

    const leadScope =
      isCorretorLike(requester.role) &&
      hasUserAction(requester.role, requester.permissions, 'leads.viewOthers')
        ? { tenantId: requireTenantId(requester) }
        : await this.teamScope.leadScope(requester);
    const tipoFiltro = query.tipo as ContatoTipo | undefined;
    const adminVeClientesCorretor =
      requester.role === Role.admin &&
      requester.tenantModules?.adminVerClientesCorretor === true;
    const isGestorCarteira =
      (requester.role === Role.admin && !adminVeClientesCorretor) ||
      requester.role === Role.gerente;

    const where: Prisma.LeadWhereInput = {
      perdidoAt: null,
      baseFria: false,
      ...(tipoFiltro ? { tipo: tipoFiltro } : {}),
      ...leadScope,
      ...(query.stage ? { stage: query.stage } : {}),
      ...(query.interesse ? { interesse: query.interesse } : {}),
      ...(query.prioridade ? { prioridade: query.prioridade } : {}),
      ...(query.origem ? { origem: query.origem } : {}),
    };

    const andExtra: Prisma.LeadWhereInput[] = [];

    if (
      requester.role !== Role.admin &&
      requester.role !== Role.super_admin &&
      requester.role !== Role.gerente
    ) {
      andExtra.push(whereNotRetrabalho);
    }

    if (query.origemAtrasoLiberacao) {
      where.origemAtrasoLiberacao = query.origemAtrasoLiberacao;
    }

    // Cliente = carteira pessoal: admin/gerente nunca listam clientes do corretor.
    if (isGestorCarteira) {
      if (tipoFiltro === ContatoTipo.cliente) {
        where.corretorId = requester.id;
      } else if (!tipoFiltro) {
        andExtra.push({
          OR: [
            { tipo: ContatoTipo.lead },
            { tipo: ContatoTipo.cliente, corretorId: requester.id },
          ],
        });
      }
    }

    if (search) {
      andExtra.push({
        OR: [
          { nome: { contains: search, mode: 'insensitive' } },
          { email: { contains: search, mode: 'insensitive' } },
          { telefone: { contains: search, mode: 'insensitive' } },
          { bairro: { contains: search, mode: 'insensitive' } },
          { cidade: { contains: search, mode: 'insensitive' } },
          ...(phoneMatchIds.length > 0
            ? [{ id: { in: phoneMatchIds } }]
            : []),
        ],
      });
    }

    if (andExtra.length > 0) {
      where.AND = [
        ...(Array.isArray(where.AND)
          ? where.AND
          : where.AND
            ? [where.AND]
            : []),
        ...andExtra,
      ];
    }

    if (query.corretorId && !this.isCorretor(requester)) {
      const allowed = await this.teamScope.canAccessCorretor(
        requester,
        query.corretorId,
      );
      if (!allowed) {
        return {
          data: [],
          meta: { total: 0, page, limit, totalPages: 1 },
        };
      }
      where.corretorId = query.corretorId;
    }

    if (query.equipeId && !this.isCorretor(requester)) {
      const equipe = await this.prisma.equipe.findFirst({
        where: {
          id: query.equipeId,
          tenantId: requireTenantId(requester),
          ...(requester.role === Role.gerente
            ? { gerenteId: requester.id }
            : {}),
        },
        select: {
          id: true,
          membros: { select: { id: true } },
        },
      });
      if (!equipe) {
        return {
          data: [],
          meta: { total: 0, page, limit, totalPages: 1 },
        };
      }
      const membroIds = equipe.membros.map((m) => m.id);
      where.AND = [
        ...(Array.isArray(where.AND)
          ? where.AND
          : where.AND
            ? [where.AND]
            : []),
        {
          OR: [
            { equipeId: equipe.id },
            ...(membroIds.length > 0
              ? [{ corretorId: { in: membroIds } }]
              : []),
          ],
        },
      ];
    }

    const tenantId = requireTenantId(requester);
    const monCtx = await this.monitoramento.loadFunilContext(tenantId);
    const monWhere = this.monitoramento.monitoramentoWhere(
      query.monitoramento,
      new Date(),
      monCtx,
    );
    if (monWhere) {
      where.AND = [
        ...(Array.isArray(where.AND)
          ? where.AND
          : where.AND
            ? [where.AND]
            : []),
        monWhere,
      ];
    }

    const [data, total] = await this.prisma.$transaction([
      this.prisma.lead.findMany({
        where,
        select: leadSelect,
        orderBy: prismaTableOrderBy(query.sort, 'nome'),
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.lead.count({ where }),
    ]);

    const decorated = await this.monitoramento.decorateLeadsWithTarefas(
      await hydrateLeadAquisicao(this.prisma, data),
      monCtx,
      requester,
    );

    const leadIds = decorated.map((lead) => lead.id);
    const docs =
      leadIds.length === 0
        ? []
        : await this.prisma.documentacao.findMany({
            where: { tenantId, leadId: { in: leadIds } },
            orderBy: { updatedAt: 'desc' },
            select: { leadId: true, status1: true, status2: true, vgv: true },
          });
    const latestDoc = new Map<
      string,
      { status1: string; status2: string; vgv: number | null }
    >();
    for (const doc of docs) {
      if (!doc.leadId || latestDoc.has(doc.leadId)) continue;
      latestDoc.set(doc.leadId, {
        status1: doc.status1,
        status2: doc.status2,
        vgv: doc.vgv,
      });
    }
    const propostas =
      leadIds.length === 0
        ? []
        : await this.prisma.proposta.groupBy({
            by: ['leadId'],
            where: { tenantId, leadId: { in: leadIds } },
            _count: { _all: true },
          });
    const propostasPorLead = new Map(
      propostas
        .filter((row) => row.leadId)
        .map((row) => [row.leadId as string, row._count._all]),
    );

    const bloqueadosSlugs = monCtx.redistribuicaoBloqueadaSlugs ?? [];

    return {
      data: decorated.map((lead) => {
        const fromBatch = latestDoc.get(lead.id);
        const fromNested = lead.documentacoes?.[0];
        return {
          ...lead,
          documentacaoStatus1:
            fromBatch?.status1 ?? fromNested?.status1 ?? null,
          documentacaoStatus2:
            fromBatch?.status2 ?? fromNested?.status2 ?? null,
          documentacaoVgv: fromBatch?.vgv ?? fromNested?.vgv ?? null,
          propostasCount: propostasPorLead.get(lead.id) ?? 0,
          podeRedistribuir: !leadImpedeRedistribuicao({
            stage: lead.stage,
            bloqueadosSlugs,
            temAgendamentoAberto: (lead.agendamentos?.length ?? 0) > 0,
          }),
        };
      }),
      meta: {
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async findOne(
    id: string,
    requester: AuthenticatedUser,
  ): Promise<LeadEntity> {
    const tenantId = requireTenantId(requester);
    const found = await this.prisma.lead.findFirst({
      where: { id, tenantId },
      select: leadSelect,
    });

    if (!found) {
      throw new NotFoundException('Lead não encontrado.');
    }
    const [lead] = await hydrateLeadAquisicao(this.prisma, [found]);

    // Perdidos: admin vê leads; corretor vê os próprios clientes.
    if (lead.perdidoAt) {
      const adminLead =
        canViewLostLeads(requester) && lead.tipo === ContatoTipo.lead;
      const corretorCliente =
        isCorretorLike(requester.role) &&
        lead.tipo === ContatoTipo.cliente &&
        lead.corretorId === requester.id;
      const soloLead =
        isCorretorLike(requester.role) &&
        lead.tipo === ContatoTipo.lead &&
        lead.corretorId === requester.id &&
        (await this.isSoloTenant(tenantId));
      if (!adminLead && !corretorCliente && !soloLead) {
        throw new NotFoundException('Lead não encontrado.');
      }
      return this.decorateOne(lead, requester);
    }

    if (lead.origemAtrasoLiberacao === AtrasoLiberacaoDestino.caca_lead) {
      return this.decorateOne(lead, requester);
    }

    if (
      lead.origemAtrasoLiberacao === AtrasoLiberacaoDestino.retrabalho &&
      this.isCorretor(requester)
    ) {
      throw new NotFoundException('Lead não encontrado.');
    }

    await this.ensureCanAccess(lead, requester);
    return this.decorateOne(lead, requester);
  }

  /** Imóveis gerais cuja renda a partir de cabe na renda do lead. */
  async imoveisCompativeis(id: string, requester: AuthenticatedUser) {
    const tenantId = requireTenantId(requester);
    const lead = await this.findOne(id, requester);
    const rendaLead = rendaComparavelDoLead(lead.renda, lead.tags);
    if (rendaLead == null) {
      return { rendaLead: null, imoveis: [] };
    }

    const imoveis = await this.prisma.empreendimento.findMany({
      where: {
        tenantId,
        ativo: true,
        rendaAPartirDe: { not: null, lte: rendaLead },
      },
      select: {
        id: true,
        nome: true,
        cidade: true,
        endereco: true,
        tipo: true,
        quartos: true,
        valorReferencia: true,
        rendaAPartirDe: true,
        imagemUrl: true,
        construtora: { select: { nome: true } },
      },
      orderBy: [{ rendaAPartirDe: 'desc' }, { nome: 'asc' }],
      take: 200,
    });

    return {
      rendaLead,
      imoveis: imoveis.map((item) => ({
        id: item.id,
        nome: item.nome,
        cidade: item.cidade,
        endereco: item.endereco,
        tipo: item.tipo,
        quartos: item.quartos,
        valorReferencia: item.valorReferencia,
        rendaAPartirDe: item.rendaAPartirDe,
        imagemUrl: item.imagemUrl,
        construtora: item.construtora?.nome ?? null,
      })),
    };
  }

  private async isSoloTenant(tenantId: string): Promise<boolean> {
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { plano: true },
    });
    return tenant?.plano === TenantPlano.solo;
  }

  /**
   * Lista leads marcados como perdidos — admin, ou corretor do plano Solo (próprios).
   */
  async findLost(
    query: QueryLeadsDto,
    requester: AuthenticatedUser,
  ): Promise<PaginatedLeads> {
    const tenantId = requireTenantId(requester);
    if (!canViewLostLeads(requester)) {
      if (
        !(await this.isSoloTenant(tenantId)) ||
        !isCorretorLike(requester.role)
      ) {
        throw new ForbiddenException(
          'Você não tem permissão para ver leads perdidos.',
        );
      }
      return this.findLostByTipo(tenantId, ContatoTipo.lead, query, {
        corretorId: requester.id,
      });
    }

    return this.findLostByTipo(tenantId, ContatoTipo.lead, query);
  }

  /** Contagem de leads perdidos por motivo (cards do topo). */
  async findLostKpis(requester: AuthenticatedUser) {
    const tenantId = requireTenantId(requester);
    const soloCorretor =
      !canViewLostLeads(requester) &&
      isCorretorLike(requester.role) &&
      (await this.isSoloTenant(tenantId));
    if (!canViewLostLeads(requester) && !soloCorretor) {
      throw new ForbiddenException(
        'Você não tem permissão para ver leads perdidos.',
      );
    }

    const groups = await this.prisma.lead.groupBy({
      by: ['motivoPerda'],
      where: {
        tenantId,
        tipo: ContatoTipo.lead,
        perdidoAt: { not: null },
        ...(soloCorretor ? { corretorId: requester.id } : {}),
      },
      _count: { _all: true },
    });

    const total = groups.reduce((sum, row) => sum + row._count._all, 0);
    const motivos = groups
      .map((row) => {
        const motivo = row.motivoPerda?.trim() || 'Sem motivo';
        const count = row._count._all;
        return {
          motivo,
          count,
          pct: total > 0 ? Math.round((count / total) * 1000) / 10 : 0,
        };
      })
      .sort((a, b) => b.count - a.count || a.motivo.localeCompare(b.motivo, 'pt-BR'));

    return { total, motivos };
  }

  /**
   * Lista clientes marcados como perdidos — exclusivo do corretor (própria carteira).
   */
  async findLostClientes(
    query: QueryLeadsDto,
    requester: AuthenticatedUser,
  ): Promise<PaginatedLeads> {
    const tenantId = requireTenantId(requester);
    if (!isCorretorLike(requester.role)) {
      throw new ForbiddenException(
        'Apenas corretores e treinees podem ver perda de cliente.',
      );
    }

    return this.findLostByTipo(tenantId, ContatoTipo.cliente, query, {
      corretorId: requester.id,
    });
  }

  private async findLostByTipo(
    tenantId: string,
    tipo: ContatoTipo,
    query: QueryLeadsDto,
    force?: { corretorId?: string },
  ): Promise<PaginatedLeads> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const search = query.search?.trim();

    const where: Prisma.LeadWhereInput = {
      tenantId,
      tipo,
      perdidoAt: { not: null },
      ...(force?.corretorId
        ? { corretorId: force.corretorId }
        : query.corretorId
          ? { corretorId: query.corretorId }
          : {}),
      ...(query.origem ? { origem: query.origem } : {}),
      ...(query.interesse ? { interesse: query.interesse } : {}),
      ...(search
        ? {
            OR: [
              { nome: { contains: search, mode: 'insensitive' } },
              { email: { contains: search, mode: 'insensitive' } },
              { telefone: { contains: search, mode: 'insensitive' } },
              { motivoPerda: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [data, total] = await this.prisma.$transaction([
      this.prisma.lead.findMany({
        where,
        select: leadSelect,
        orderBy: prismaTableOrderBy(query.sort, 'nome'),
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.lead.count({ where }),
    ]);

    const bloqueadosSlugs = (
      await this.monitoramento.loadFunilContext(tenantId)
    ).redistribuicaoBloqueadaSlugs ?? [];

    return {
      data: data.map((lead) =>
        withDocumentacaoStatus(lead, bloqueadosSlugs ?? []),
      ),
      meta: {
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async update(
    id: string,
    dto: UpdateLeadDto,
    requester: AuthenticatedUser,
  ): Promise<LeadEntity> {
    const tenantId = requireTenantId(requester);
    await this.ensureExistsAndAccessible(id, requester);

    // Corretor não pode reatribuir o lead para outra pessoa.
    let assignment:
      | { corretorId: string | null; equipeId: string | null }
      | undefined;
    let previousCorretorId: string | null | undefined;
    let previousEquipeId: string | null | undefined;
    let previousOrigemAtraso: AtrasoLiberacaoDestino | null | undefined;
    if (dto.corretorId !== undefined || dto.equipeId !== undefined) {
      if (this.isCorretor(requester)) {
        throw new ForbiddenException(
          'Você não pode reatribuir o lead para outro corretor.',
        );
      }
      const current = await this.prisma.lead.findFirst({
        where: { id, tenantId },
        select: {
          corretorId: true,
          equipeId: true,
          origemAtrasoLiberacao: true,
        },
      });
      previousCorretorId = current?.corretorId ?? null;
      previousEquipeId = current?.equipeId ?? null;
      previousOrigemAtraso = current?.origemAtrasoLiberacao ?? null;
      const ownerChanges =
        (dto.corretorId !== undefined &&
          dto.corretorId !== (current?.corretorId ?? null)) ||
        (dto.equipeId !== undefined &&
          dto.equipeId !== (current?.equipeId ?? null));
      if (ownerChanges) {
        await this.assertPodeRedistribuir(tenantId, id);
      }
      if (
        previousOrigemAtraso === AtrasoLiberacaoDestino.retrabalho &&
        !this.canManageRetrabalho(requester)
      ) {
        throw new ForbiddenException(
          'Somente gerente ou administrador podem reatribuir um lead de retrabalho.',
        );
      }
      // Sempre reenvia o par completo: se só equipe muda, zera corretor (pool);
      // se só corretor muda, herda equipe do corretor.
      const nextCorretorId =
        dto.corretorId !== undefined
          ? dto.corretorId
          : dto.equipeId !== undefined
            ? null
            : (current?.corretorId ?? null);
      const nextEquipeId =
        dto.equipeId !== undefined
          ? dto.equipeId
          : dto.corretorId !== undefined
            ? null
            : (current?.equipeId ?? null);
      assignment = await this.resolveAssignment(
        {
          corretorId: nextCorretorId,
          equipeId: nextEquipeId,
        },
        requester,
        tenantId,
      );
    }

    const currentStage =
      dto.stage !== undefined
        ? await this.prisma.lead.findFirst({
            where: { id, tenantId },
            select: { stage: true, funilId: true },
          })
        : null;
    if (dto.stage !== undefined) {
      await this.ensureStageIsValid(
        tenantId,
        dto.stage,
        currentStage?.funilId,
      );
    }
    const stageChanged =
      dto.stage !== undefined && currentStage && currentStage.stage !== dto.stage;
    const timing = stageChanged
      ? await this.monitoramento.stageChangeData(
          tenantId,
          dto.stage!,
          new Date(),
          currentStage?.funilId,
        )
      : null;

    if (dto.telefone !== undefined) {
      await this.assertTelefoneDisponivel(tenantId, dto.telefone, id);
    }

    const antesPublico = await this.prisma.lead.findFirst({
      where: { id, tenantId },
      select: {
        tipo: true,
        nome: true,
        telefone: true,
        email: true,
        origem: true,
        interesse: true,
        categoria: true,
        cidade: true,
        bairro: true,
        prioridade: true,
      },
    });
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.lead.update({
      where: { id },
      data: {
        ...(dto.nome !== undefined ? { nome: dto.nome.trim() } : {}),
        ...(dto.telefone !== undefined ? { telefone: dto.telefone.trim() } : {}),
        ...(dto.email !== undefined
          ? {
              email: dto.email?.trim()
                ? dto.email.toLowerCase().trim()
                : `contato.${(dto.telefone ?? '').replace(/\D/g, '') || id.slice(0, 8)}@sem-email.local`,
            }
          : {}),
        ...(dto.origem !== undefined
          ? { origem: dto.origem.trim() || 'Não informado' }
          : {}),
        ...(dto.interesse !== undefined ? { interesse: dto.interesse } : {}),
        ...(dto.categoria !== undefined ? { categoria: dto.categoria || null } : {}),
        ...(dto.cidade !== undefined ? { cidade: dto.cidade.trim() } : {}),
        ...(dto.bairro !== undefined ? { bairro: dto.bairro.trim() } : {}),
        ...(dto.stage !== undefined ? { stage: dto.stage } : {}),
        ...(dto.prioridade !== undefined ? { prioridade: dto.prioridade } : {}),
        ...(dto.renda !== undefined ? { renda: dto.renda } : {}),
        ...(dto.tipoRenda !== undefined
          ? {
              tipoRenda:
                dto.tipoRenda === null ? null : dto.tipoRenda.trim() || null,
            }
          : {}),
        ...(dto.estadoCivil !== undefined
          ? {
              estadoCivil:
                dto.estadoCivil === null
                  ? null
                  : dto.estadoCivil.trim() || null,
            }
          : {}),
        ...(dto.temConjuge !== undefined ? { temConjuge: dto.temConjuge } : {}),
        ...(dto.conjuge !== undefined
          ? { conjuge: sanitizeConjuge(dto.conjuge) }
          : {}),
        ...(dto.cpf !== undefined
          ? { cpf: dto.cpf === null ? null : dto.cpf.trim() || null }
          : {}),
        ...(dto.rg !== undefined
          ? { rg: dto.rg === null ? null : dto.rg.trim() || null }
          : {}),
        ...(dto.endereco !== undefined
          ? {
              endereco:
                dto.endereco === null ? null : dto.endereco.trim() || null,
            }
          : {}),
        ...(dto.cep !== undefined
          ? { cep: dto.cep === null ? null : dto.cep.trim() || null }
          : {}),
        ...(dto.orcamentoMax !== undefined
          ? { orcamentoMax: dto.orcamentoMax }
          : {}),
        ...(dto.quartosMin !== undefined ? { quartosMin: dto.quartosMin } : {}),
        ...(dto.vagasMin !== undefined ? { vagasMin: dto.vagasMin } : {}),
        ...(dto.prospeccao !== undefined
          ? { prospeccao: sanitizeProspeccao(dto.prospeccao) }
          : {}),
        ...(dto.tags !== undefined ? { tags: dto.tags } : {}),
        ...(assignment
          ? {
              corretorId: assignment.corretorId,
              equipeId: assignment.equipeId,
              origemAtrasoLiberacao: null,
              atrasoLiberadoAt: null,
              lastMovementAt: new Date(),
              ...(previousOrigemAtraso === AtrasoLiberacaoDestino.retrabalho
                ? {
                    triagemOrigemHerdada: AtrasoLiberacaoDestino.retrabalho,
                    lastTriagemAt: new Date(),
                  }
                : assignment.corretorId
                  ? {
                      triagemOrigemHerdada: AtrasoLiberacaoDestino.caca_lead,
                      lastTriagemAt: new Date(),
                    }
                  : {}),
              ...(assignment.corretorId
                ? {
                    prazoDueAt: null,
                    alertaProximoAt: null,
                  }
                : {}),
            }
          : {}),
        ...(dto.createdAt !== undefined
          ? {
              createdAt:
                parseOptionalCreatedAt(dto.createdAt) ?? undefined,
            }
          : {}),
        ...(timing ?? {}),
      },
      select: leadSelect,
    });
      if (row.tipo === ContatoTipo.lead && antesPublico?.tipo === ContatoTipo.lead) {
        const { leadPublicoMudou } = await import('../api-v1/webhooks/webhook-eventos');
        if (leadPublicoMudou(antesPublico, row)) {
          await this.webhooks?.gravar(tx, {
            tenantId,
            nome: 'lead.updated',
            resourceId: row.id,
            resourceType: 'lead',
          });
        }
        if (stageChanged) {
          await this.webhooks?.gravar(tx, {
            tenantId,
            nome: 'lead.stage_changed',
            resourceId: row.id,
            resourceType: 'lead',
          });
        }
      }
      return row;
    });
    if (!stageChanged) {
      await this.monitoramento.recordMovement(id, 'edicao');
    }
    if (
      assignment &&
      (assignment.corretorId !== previousCorretorId ||
        assignment.equipeId !== previousEquipeId)
    ) {
      await this.recordReatribuicaoHistorico({
        leadId: id,
        tenantId,
        autorId: requester.id,
        autorNome: requester.name,
        fromCorretorId: previousCorretorId ?? null,
        toCorretorId: assignment.corretorId,
        fromEquipeId: previousEquipeId ?? null,
        toEquipeId: assignment.equipeId,
        retrabalho:
          previousOrigemAtraso === AtrasoLiberacaoDestino.retrabalho,
        cacaLead: previousOrigemAtraso === AtrasoLiberacaoDestino.caca_lead,
      });
    }
    if (
      assignment?.corretorId &&
      assignment.corretorId !== previousCorretorId
    ) {
      void this.leadNotify.notifyAssigned({
        tenantId,
        userId: assignment.corretorId,
        lead: this.notifySnapshot(updated),
      });
    }
    return this.decorateOne(updated, requester);
  }

  async updateStage(
    id: string,
    dto: {
      stage: string;
      construtoraId?: string;
      empreendimentoId?: string;
      omitTriagem?: boolean;
      temEntrada?: boolean;
      valorEntrada?: number | null;
      temFgts?: boolean;
      valorFgts?: number | null;
      temDependente?: boolean;
    },
    requester: AuthenticatedUser,
  ): Promise<LeadEntity> {
    const tenantId = requireTenantId(requester);
    await this.ensureExistsAndAccessible(id, requester);
    const stage = dto.stage;

    const previous = await this.prisma.lead.findFirst({
      where: { id, tenantId },
      select: {
        stage: true,
        tipo: true,
        funilId: true,
        construtoraId: true,
        empreendimentoId: true,
      },
    });
    await this.ensureStageIsValid(tenantId, stage, previous?.funilId);
    const stageAnterior = previous?.stage ?? null;

    if (requester.role === Role.analista) {
      // Analista não move o funil comercial; opera pela fila de Análise.
      throw new ForbiddenException(
        'Analistas operam pela fila de Análise (Assumir / parecer).',
      );
    }

    let construtoraId = previous?.construtoraId ?? null;
    let empreendimentoId = previous?.empreendimentoId ?? null;

    const stagePapel = await this.funis.getPapelBySlug(tenantId, stage);
    const isAnalise = stagePapel === FunilEtapaPapel.analise;

    if (isAnalise) {
      if (dto.construtoraId) construtoraId = dto.construtoraId;
      if (dto.empreendimentoId) empreendimentoId = dto.empreendimentoId;
    }

    const stageChanged = Boolean(stageAnterior && stageAnterior !== stage);
    const timing = stageChanged
      ? await this.monitoramento.stageChangeData(
          tenantId,
          stage,
          new Date(),
          previous?.funilId,
        )
      : null;

    const etapaPerdida = stagePapel === FunilEtapaPapel.perdido;
    const lead = await this.prisma.$transaction(async (tx) => {
      const row = await tx.lead.update({
      where: { id },
      data: {
        stage,
        ...(isAnalise && (dto.construtoraId || dto.empreendimentoId)
          ? { construtoraId, empreendimentoId }
          : {}),
        ...(timing ?? {}),
        ...(etapaPerdida
          ? {
              perdidoAt: new Date(),
              motivoPerda: 'Perda no funil',
              perdidoPorId: requester.id,
              roletaPrazoAt: null,
              roletaRedistribuido: false,
              filaDistribuidoAt: new Date(),
            }
          : {}),
      },
      select: leadSelect,
    });
      if (
        stageChanged &&
        previous?.tipo === ContatoTipo.lead &&
        row.tipo === ContatoTipo.lead
      ) {
        await this.webhooks?.gravar(tx, {
          tenantId,
          nome: 'lead.stage_changed',
          resourceId: row.id,
          resourceType: 'lead',
        });
      }
      return row;
    });
    if (isAnalise && dto.empreendimentoId) {
      await this.upsertInteresseAtivo(
        id,
        tenantId,
        dto.empreendimentoId,
        lead.corretorId,
      );
    }

    // Registra na Triagem a mudança de etapa, salvo quando o funil vai
    // consolidar um único evento após o modal de relato.
    if (!dto.omitTriagem && stageAnterior && stageAnterior !== stage) {
      const stages = await this.funis.listProgressionStages(
        tenantId,
        previous?.funilId,
      );
      const hops = forwardStageHops(stages, stageAnterior, stage);
      const now = new Date();
      await this.prisma.triagemEvent.createMany({
        data: hops.map((hop, i) => ({
          leadId: id,
          autorId: requester.id,
          texto: hopAutoTexto(hop),
          stageAnterior: hop.fromSlug,
          stageNovo: hop.toSlug,
          origem: TriagemOrigem.funil,
          createdAt: new Date(now.getTime() + i),
        })),
      });
      await this.monitoramento.recordMovement(id, 'triagem');
    }

    if (isAnalise) {
      await this.analiseService.ensureForLead(id, requester.id, tenantId, {
        temEntrada: dto.temEntrada,
        valorEntrada: dto.valorEntrada,
        temFgts: dto.temFgts,
        valorFgts: dto.valorFgts,
        temDependente: dto.temDependente,
      });
    }

    return this.decorateOne(lead, requester);
  }

  /** Lead do funil comercial passa a ser cliente da carteira e do funil de clientes. */
  async tornarCliente(id: string, requester: AuthenticatedUser) {
    const tenantId = requireTenantId(requester);
    await this.ensureExistsAndAccessible(id, requester);
    const current = await this.prisma.lead.findFirst({
      where: { id, tenantId },
      select: {
        id: true,
        tipo: true,
        nome: true,
        perdidoAt: true,
        corretorId: true,
        equipeId: true,
      },
    });
    if (!current) throw new NotFoundException('Lead não encontrado.');
    if (current.perdidoAt) {
      throw new BadRequestException(
        'Um lead perdido não pode virar cliente.',
      );
    }
    if (current.tipo === ContatoTipo.cliente) {
      throw new BadRequestException('Este contato já é cliente.');
    }

    const now = new Date();
    const updated = await this.prisma.lead.update({
      where: { id },
      data: {
        tipo: ContatoTipo.cliente,
        roletaPrazoAt: null,
        roletaRedistribuido: false,
        lastMovementAt: now,
      },
      select: leadSelect,
    });
    await this.prisma.triagemEvent.create({
      data: {
        leadId: id,
        autorId: requester.id,
        texto: `${requester.name} transformou este lead em cliente. Saiu da tabela e do funil de leads e passou para a seção de clientes e o funil de clientes.`,
        origem: TriagemOrigem.manual,
      },
    });
    await registrarAtribuicoes(this.prisma, [
      {
        tenantId,
        leadId: id,
        acao: LeadAtribuicaoAcao.transformacao,
        actorId: requester.id,
        fromCorretorId: current.corretorId,
        toCorretorId: current.corretorId,
        fromEquipeId: current.equipeId,
        toEquipeId: current.equipeId,
        origem: TriagemOrigem.manual,
      },
    ]);
    return this.decorateOne(updated, requester);
  }

  async addInteresse(
    leadId: string,
    dto: CreateLeadInteresseDto,
    requester: AuthenticatedUser,
  ) {
    const tenantId = requireTenantId(requester);
    await this.ensureExistsAndAccessible(leadId, requester);
    const empreendimentoId = dto.empreendimentoId || null;
    const imovelId = dto.imovelId || null;
    if (Boolean(empreendimentoId) === Boolean(imovelId)) {
      throw new BadRequestException(
        'Informe um empreendimento ou um imóvel de captação, não os dois.',
      );
    }
    if (empreendimentoId) {
      await this.assertEmpreendimentoNoTenant(tenantId, empreendimentoId);
    } else if (imovelId) {
      await this.assertImovelNoTenant(tenantId, imovelId);
    }
    const now = new Date();
    const dataInteresse = dto.dataInteresse
      ? new Date(dto.dataInteresse)
      : now;
    const status = this.parseInteresseStatus(dto.status, 'ativo');
    const existing = empreendimentoId
      ? await this.prisma.leadEmpreendimentoInteresse.findUnique({
          where: {
            leadId_empreendimentoId: { leadId, empreendimentoId },
          },
        })
      : await this.prisma.leadEmpreendimentoInteresse.findUnique({
          where: {
            leadId_imovelId: { leadId, imovelId: imovelId! },
          },
        });
    const leadRow = await this.prisma.lead.findFirst({
      where: { id: leadId, tenantId },
      select: { corretorId: true },
    });
    const corretorId =
      dto.corretorId === undefined
        ? (leadRow?.corretorId ?? requester.id)
        : dto.corretorId;
    if (existing) {
      await this.prisma.leadEmpreendimentoInteresse.update({
        where: { id: existing.id },
        data: {
          status: existing.removidoEm
            ? InteresseEmpreendimentoStatus.ativo
            : status,
          observacoes: dto.observacoes?.trim() ?? existing.observacoes,
          corretorId,
          dataInteresse: existing.removidoEm
            ? dataInteresse
            : existing.dataInteresse,
          ultimaInteracao: now,
          removidoEm: null,
        },
      });
    } else {
      await this.prisma.leadEmpreendimentoInteresse.create({
        data: {
          tenantId,
          leadId,
          empreendimentoId,
          imovelId,
          status,
          observacoes: dto.observacoes?.trim() ?? '',
          corretorId,
          dataInteresse,
          ultimaInteracao: now,
        },
      });
    }
    await this.syncLeadEmpreendimentoPrincipal(leadId, tenantId);
    const updated = await this.prisma.lead.findFirstOrThrow({
      where: { id: leadId, tenantId },
      select: leadSelect,
    });
    return this.decorateOne(updated, requester);
  }

  async updateInteresse(
    leadId: string,
    interesseId: string,
    dto: UpdateLeadInteresseDto,
    requester: AuthenticatedUser,
  ) {
    const tenantId = requireTenantId(requester);
    await this.ensureExistsAndAccessible(leadId, requester);
    const row = await this.prisma.leadEmpreendimentoInteresse.findFirst({
      where: { id: interesseId, leadId, tenantId },
    });
    if (!row) throw new NotFoundException('Interesse não encontrado.');
    const status = dto.status
      ? this.parseInteresseStatus(dto.status, row.status)
      : undefined;
    await this.prisma.leadEmpreendimentoInteresse.update({
      where: { id: row.id },
      data: {
        ...(status ? { status } : {}),
        ...(dto.observacoes !== undefined
          ? { observacoes: dto.observacoes.trim() }
          : {}),
        ...(dto.corretorId !== undefined ? { corretorId: dto.corretorId } : {}),
        ...(dto.dataInteresse
          ? { dataInteresse: new Date(dto.dataInteresse) }
          : {}),
        ultimaInteracao: new Date(),
        ...(status === InteresseEmpreendimentoStatus.descartado
          ? { removidoEm: row.removidoEm ?? new Date() }
          : status
            ? { removidoEm: null }
            : {}),
      },
    });
    await this.syncLeadEmpreendimentoPrincipal(leadId, tenantId);
    const updated = await this.prisma.lead.findFirstOrThrow({
      where: { id: leadId, tenantId },
      select: leadSelect,
    });
    return this.decorateOne(updated, requester);
  }

  async removeInteresse(
    leadId: string,
    interesseId: string,
    requester: AuthenticatedUser,
  ) {
    const tenantId = requireTenantId(requester);
    await this.ensureExistsAndAccessible(leadId, requester);
    const row = await this.prisma.leadEmpreendimentoInteresse.findFirst({
      where: { id: interesseId, leadId, tenantId },
    });
    if (!row) throw new NotFoundException('Interesse não encontrado.');
    await this.prisma.leadEmpreendimentoInteresse.update({
      where: { id: row.id },
      data: {
        status: InteresseEmpreendimentoStatus.descartado,
        removidoEm: row.removidoEm ?? new Date(),
        ultimaInteracao: new Date(),
      },
    });
    await this.syncLeadEmpreendimentoPrincipal(leadId, tenantId);
    const updated = await this.prisma.lead.findFirstOrThrow({
      where: { id: leadId, tenantId },
      select: leadSelect,
    });
    return this.decorateOne(updated, requester);
  }

  /**
   * Marca lead de captação como perdido (módulo Leads Perdidos).
   * Cliente da carteira: exclusão definitiva — não entra em Leads Perdidos.
   */
  async markLost(
    id: string,
    motivo: string,
    requester: AuthenticatedUser,
  ): Promise<LeadEntity> {
    const tenantId = requireTenantId(requester);
    await this.ensureExistsAndAccessible(id, requester);

    const motivoTrim = motivo.trim();
    if (!motivoTrim) {
      throw new BadRequestException('Informe o motivo da exclusão.');
    }

    if (isCorretorLike(requester.role)) {
      const catalogMotivo = await this.prisma.catalogItem.findFirst({
        where: {
          tenantId,
          type: CatalogType.motivo_perda,
          label: motivoTrim,
          active: true,
        },
        select: { id: true },
      });
      if (!catalogMotivo) {
        throw new BadRequestException(
          'Use um motivo de perda cadastrado pela gerência.',
        );
      }
    }

    const existing = await this.prisma.lead.findFirst({
      where: { id, tenantId },
      select: leadSelect,
    });
    if (!existing) {
      throw new NotFoundException('Lead não encontrado.');
    }

    // Move para a etapa com papel perdido (fallback slug legado).
    // Clientes e leads usam soft-delete (perdidoAt) — clientes vão para
    // "Perda de cliente" (corretor); leads para "Leads Perdidos" (admin).
    const perdidoStage =
      (await this.funis.getSlugByPapel(
        tenantId,
        FunilEtapaPapel.perdido,
        existing.funilId,
      )) ?? undefined;

    const timing = perdidoStage
      ? await this.monitoramento.stageChangeData(
          tenantId,
          perdidoStage,
          new Date(),
          existing.funilId,
        )
      : null;

    const updated = await this.prisma.lead.update({
      where: { id },
      data: {
        ...(perdidoStage ? { stage: perdidoStage } : {}),
        ...(timing ?? {}),
        perdidoAt: new Date(),
        motivoPerda: motivoTrim,
        perdidoPorId: requester.id,
        roletaPrazoAt: null,
        roletaRedistribuido: false,
        filaDistribuidoAt: new Date(),
      },
      select: leadSelect,
    });
    return this.decorateOne(updated, requester);
  }

  /** Tira o lead de Leads perdidos e devolve ao início do funil, no corretor escolhido. */
  async restaurar(
    id: string,
    corretorId: string,
    requester: AuthenticatedUser,
  ): Promise<LeadEntity> {
    const tenantId = requireTenantId(requester);
    if (requester.role === Role.gerente && !canViewLostLeads(requester)) {
      throw new ForbiddenException(
        'Você não tem permissão para restaurar leads perdidos.',
      );
    }
    if (!corretorId?.trim()) {
      throw new BadRequestException('Selecione o corretor que vai receber o lead.');
    }
    const existing = await this.prisma.lead.findFirst({
      where: { id, tenantId, perdidoAt: { not: null } },
      select: leadSelect,
    });
    if (!existing) {
      throw new NotFoundException('Lead perdido não encontrado.');
    }
    const corretor = await this.prisma.user.findFirst({
      where: {
        id: corretorId,
        tenantId,
        status: UserStatus.ativo,
        role: { in: [Role.corretor, Role.treinee, Role.gerente] },
      },
      select: { id: true, equipeId: true },
    });
    if (!corretor) {
      throw new BadRequestException('Corretor inválido para receber o lead.');
    }
    const placement = await this.funis.comercialPlacement(tenantId);
    const timing = await this.monitoramento.stageChangeData(
      tenantId,
      placement.stage,
      new Date(),
      placement.funilId,
    );
    const updated = await this.prisma.lead.update({
      where: { id },
      data: {
        funilId: placement.funilId,
        stage: placement.stage,
        ...(timing ?? {}),
        perdidoAt: null,
        motivoPerda: null,
        perdidoPorId: null,
        corretorId: corretor.id,
        equipeId: corretor.equipeId,
        roletaPrazoAt: null,
        roletaRedistribuido: false,
      },
      select: leadSelect,
    });
    void this.leadNotify.notifyAssigned({
      tenantId,
      userId: corretor.id,
      lead: this.notifySnapshot(updated),
    });
    return this.decorateOne(updated, requester);
  }

  /**
   * Soft-delete em lote: um único update, sem decorate por item
   * (o decorate individual estoura timeout/CPU em dezenas de leads).
   */
  async markLostMany(
    ids: string[],
    motivo: string,
    requester: AuthenticatedUser,
  ): Promise<{ ok: true; updated: number; skipped: number; ids: string[] }> {
    const tenantId = requireTenantId(requester);
    const unique = [...new Set(ids)];
    const motivoTrim = motivo.trim();
    if (!motivoTrim) {
      throw new BadRequestException('Informe o motivo da exclusão.');
    }

    if (isCorretorLike(requester.role)) {
      const catalogMotivo = await this.prisma.catalogItem.findFirst({
        where: {
          tenantId,
          type: CatalogType.motivo_perda,
          label: motivoTrim,
          active: true,
        },
        select: { id: true },
      });
      if (!catalogMotivo) {
        throw new BadRequestException(
          'Use um motivo de perda cadastrado pela gerência.',
        );
      }
    }

    const rows = await this.prisma.lead.findMany({
      where: {
        tenantId,
        id: { in: unique },
        perdidoAt: null,
      },
      select: {
        id: true,
        corretorId: true,
        equipeId: true,
        funilId: true,
        origemAtrasoLiberacao: true,
      },
    });

    const allowed = await this.filterAccessibleLeadIds(rows, requester);

    if (allowed.length === 0) {
      return { ok: true, updated: 0, skipped: unique.length, ids: [] };
    }

    const now = new Date();
    const allowedRows = rows.filter((row) => allowed.includes(row.id));
    const byFunil = new Map<string, string[]>();
    for (const row of allowedRows) {
      const list = byFunil.get(row.funilId) ?? [];
      list.push(row.id);
      byFunil.set(row.funilId, list);
    }

    for (const [funilId, ids] of byFunil) {
      const perdidoStage =
        (await this.funis.getSlugByPapel(
          tenantId,
          FunilEtapaPapel.perdido,
          funilId,
        )) ?? undefined;
      const timing = perdidoStage
        ? await this.monitoramento.stageChangeData(
            tenantId,
            perdidoStage,
            now,
            funilId,
          )
        : null;
      await this.prisma.lead.updateMany({
        where: { tenantId, id: { in: ids }, perdidoAt: null },
        data: {
          ...(perdidoStage ? { stage: perdidoStage } : {}),
          ...(timing ?? {}),
          perdidoAt: now,
          motivoPerda: motivoTrim,
          perdidoPorId: requester.id,
          roletaPrazoAt: null,
          roletaRedistribuido: false,
          filaDistribuidoAt: now,
        },
      });
    }

    return {
      ok: true,
      updated: allowed.length,
      skipped: unique.length - allowed.length,
      ids: allowed,
    };
  }

  async remove(id: string, requester: AuthenticatedUser): Promise<void> {
    const tenantId = requireTenantId(requester);
    // Hard delete só para admin/super_admin.
    // Lead ativo pode sair direto. Cliente só depois de marcado como perdido.
    if (!canViewLostLeads(requester)) {
      throw new ForbiddenException(
        'Para remover um lead da operação, informe o motivo — ele irá para Leads Perdidos.',
      );
    }
    const lead = await this.prisma.lead.findFirst({
      where: { id, tenantId },
      select: { id: true, perdidoAt: true, tipo: true },
    });
    if (!lead) {
      throw new NotFoundException('Lead não encontrado.');
    }
    if (requester.role === Role.gerente && !lead.perdidoAt) {
      throw new ForbiddenException(
        'Gerente só pode excluir leads que já estão perdidos.',
      );
    }
    if (!lead.perdidoAt && lead.tipo !== ContatoTipo.lead) {
      throw new BadRequestException(
        'Marque o registro como perdido antes de excluí-lo definitivamente.',
      );
    }

    // A ficha de documentação fica. Só solta o vínculo com o lead.
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.documentacao.updateMany({
          where: { tenantId, leadId: id },
          data: { leadId: null },
        });
        await tx.lead.delete({ where: { id } });
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2003'
      ) {
        throw new BadRequestException(
          'Não foi possível excluir o lead: há registros financeiros ou vínculos que impedem a remoção.',
        );
      }
      throw err;
    }
  }

  async removeMany(
    ids: string[],
    requester: AuthenticatedUser,
  ): Promise<{ ok: true; deleted: number; failed: number; failedIds: string[] }> {
    const tenantId = requireTenantId(requester);
    if (!canViewLostLeads(requester)) {
      throw new ForbiddenException(
        'Para remover um lead da operação, informe o motivo — ele irá para Leads Perdidos.',
      );
    }

    const unique = [...new Set(ids)];
    const leads = await this.prisma.lead.findMany({
      where: {
        tenantId,
        id: { in: unique },
        ...(requester.role === Role.gerente
          ? { perdidoAt: { not: null } }
          : { OR: [{ perdidoAt: { not: null } }, { tipo: ContatoTipo.lead }] }),
      },
      select: { id: true },
    });
    const allowed = leads.map((l) => l.id);
    const failedIds: string[] = unique.filter((id) => !allowed.includes(id));

    if (allowed.length === 0) {
      return { ok: true, deleted: 0, failed: failedIds.length, failedIds };
    }

    const CHUNK = 40;
    let deleted = 0;
    const pending = [...allowed];
    while (pending.length > 0) {
      const chunk = pending.splice(0, CHUNK);
      try {
        await this.prisma.$transaction(async (tx) => {
          await tx.documentacao.updateMany({
            where: { tenantId, leadId: { in: chunk } },
            data: { leadId: null },
          });
          await tx.lead.deleteMany({
            where: { tenantId, id: { in: chunk } },
          });
        });
        deleted += chunk.length;
      } catch (err) {
        if (
          !(
            err instanceof Prisma.PrismaClientKnownRequestError &&
            err.code === 'P2003'
          )
        ) {
          throw err;
        }
        for (const id of chunk) {
          try {
            await this.remove(id, requester);
            deleted += 1;
          } catch {
            failedIds.push(id);
          }
        }
      }
    }

    return { ok: true, deleted, failed: failedIds.length, failedIds };
  }

  /**
   * Lista corretores ativos para o select de atribuição.
   * Admin/analista: todos os corretores do tenant.
   * Gerente: apenas corretores da própria equipe.
   * Corretor: apenas o próprio.
   * Inclui gerenteId da equipe do corretor (para auto-preencher documentação).
   */
  async listAssignees(requester: AuthenticatedUser): Promise<
    {
      id: string;
      name: string;
      role: Role;
      cor: string | null;
      gerenteId: string | null;
      gerente: { id: string; name: string } | null;
    }[]
  > {
    const tenantId = requireTenantId(requester);
    const assigneeSelect = {
      id: true,
      name: true,
      role: true,
      cor: true,
      equipe: {
        select: {
          gerenteId: true,
          gerente: { select: { id: true, name: true } },
        },
      },
    } as const;

    const mapAssignee = (u: {
      id: string;
      name: string;
      role: Role;
      cor: string | null;
      equipe: {
        gerenteId: string;
        gerente: { id: string; name: string } | null;
      } | null;
    }) => ({
      id: u.id,
      name: u.name,
      role: u.role,
      cor: u.cor,
      gerenteId: u.equipe?.gerenteId ?? null,
      gerente: u.equipe?.gerente ?? null,
    });

    if (this.isCorretor(requester)) {
      const self = await this.prisma.user.findFirst({
        where: { id: requester.id, tenantId },
        select: assigneeSelect,
      });
      if (!self) {
        return [
          {
            id: requester.id,
            name: requester.name,
            role: requester.role,
            cor: null,
            gerenteId: null,
            gerente: null,
          },
        ];
      }
      return [mapAssignee(self)];
    }

    // Admin e analista veem todos os corretores do tenant.
    // Gerente usa o escopo da equipe (TeamScopeService).
    const seeAllCorretores =
      requester.role === Role.admin ||
      requester.role === Role.super_admin ||
      requester.role === Role.analista;
    const ids = seeAllCorretores
      ? null
      : await this.teamScope.getVisibleCorretorIds(requester);

    // Analista/admin/gerente: inclui carteiras de gestores no funil/análise.
    const includeCarteiraGestores =
      requester.role === Role.admin ||
      requester.role === Role.super_admin ||
      requester.role === Role.gerente ||
      requester.role === Role.analista;

    const rows = await this.prisma.user.findMany({
      where: {
        tenantId,
        status: UserStatus.ativo,
        OR: [
          {
            role: { in: [Role.corretor, Role.treinee] },
            ...(ids !== null
              ? {
                  id: {
                    in: ids.filter((id) => id !== requester.id),
                  },
                }
              : {}),
          },
          ...(includeCarteiraGestores
            ? requester.role === Role.analista ||
              requester.role === Role.admin ||
              requester.role === Role.super_admin
              ? [{ role: Role.admin }, { role: Role.gerente }]
              : requester.role === Role.gerente
                ? [{ id: requester.id }, { role: Role.gerente }, { role: Role.admin }]
                : [{ id: requester.id }]
            : []),
        ],
      },
      select: assigneeSelect,
      orderBy: { name: 'asc' },
    });
    return rows.map(mapAssignee);
  }

  async listCacaLead(requester: AuthenticatedUser) {
    const tenantId = requireTenantId(requester);
    await this.assertCacaLeadAtivo(tenantId);
    const ctx = await this.monitoramento.loadFunilContext(tenantId);
    const now = new Date();
    const data = await this.prisma.lead.findMany({
      where: {
        tenantId,
        tipo: ContatoTipo.lead,
        perdidoAt: null,
        ...(ctx.terminalSlugs.length > 0
          ? { stage: { notIn: ctx.terminalSlugs } }
          : {}),
        ...excludeVendaOuVgvWhere(ctx.redistribuicaoBloqueadaSlugs ?? []),
      },
      select: leadSelect,
      orderBy: { lastMovementAt: 'asc' },
    });
    const decorated = await this.monitoramento.decorateLeadsWithTarefas(
      data,
      ctx,
      requester,
      now,
    );
    // Mesmo critério visual do funil (prazo, inatividade ou retrabalho).
    // Não desvincula nem tira do kanban: só lista para pegar/reatribuir.
    return decorated.filter((lead) => {
      if (lead.origemAtrasoLiberacao === AtrasoLiberacaoDestino.retrabalho) {
        return true;
      }
      return lead.monitoramento.visual === 'vermelho';
    });
  }

  async pegarCacaLead(id: string, requester: AuthenticatedUser) {
    this.assertPodePegarCacaLead(requester);
    const tenantId = requireTenantId(requester);
    await this.assertCacaLeadAtivo(tenantId);
    const self = await this.prisma.user.findFirst({
      where: { id: requester.id, tenantId },
      select: { id: true, equipeId: true },
    });
    if (!self) {
      throw new ForbiddenException('Usuário não encontrado neste tenant.');
    }

    const current = await this.prisma.lead.findFirst({
      where: {
        id,
        tenantId,
        tipo: ContatoTipo.lead,
        perdidoAt: null,
      },
      select: {
        id: true,
        corretorId: true,
        equipeId: true,
        origemAtrasoLiberacao: true,
      },
    });
    if (!current) {
      throw new NotFoundException('Lead não encontrado.');
    }
    if (current.corretorId === self.id) {
      throw new ConflictException('Este lead já está na sua carteira.');
    }
    await this.assertPodeRedistribuir(tenantId, id);

    const now = new Date();
    await this.prisma.lead.update({
      where: { id },
      data: {
        corretorId: self.id,
        equipeId: self.equipeId,
        ...dadosAposRedistribuir({
          retrabalho: isOrigemRetrabalho(current.origemAtrasoLiberacao),
          now,
          resetPrazo: true,
        }),
        ...(isOrigemRetrabalho(current.origemAtrasoLiberacao)
          ? {}
          : {
              triagemOrigemHerdada: AtrasoLiberacaoDestino.caca_lead,
              lastTriagemAt: now,
            }),
      },
    });
    await this.recordReatribuicaoHistorico({
      leadId: id,
      tenantId,
      autorId: requester.id,
      autorNome: requester.name,
      fromCorretorId: current.corretorId,
      toCorretorId: self.id,
      fromEquipeId: current.equipeId,
      toEquipeId: self.equipeId,
      retrabalho: false,
      cacaLead: true,
    });

    const lead = await this.prisma.lead.findFirst({
      where: { id, tenantId },
      select: leadSelect,
    });
    if (!lead) throw new NotFoundException('Lead não encontrado.');
    await this.monitoramento.recordMovement(id, 'edicao');
    return this.decorateOne(lead, requester);
  }

  async historicoAtribuicao(id: string, requester: AuthenticatedUser) {
    await this.findOne(id, requester);
    const tenantId = requireTenantId(requester);
    const rows = await this.prisma.$queryRaw<
      Array<{
        id: string;
        acao: string;
        criadoEm: Date;
        cadastradoEm: Date;
        ator: string | null;
        atorPerfil: string | null;
        deCorretor: string | null;
        paraCorretor: string | null;
        deEquipe: string | null;
        paraEquipe: string | null;
      }>
    >`
      SELECT
        r.id,
        r.acao::text AS acao,
        r."createdAt" AS "criadoEm",
        l."createdAt" AS "cadastradoEm",
        COALESCE(actor.name, relato.nome) AS ator,
        COALESCE(actor.role::text, relato.role) AS "atorPerfil",
        de_corretor.name AS "deCorretor",
        para_corretor.name AS "paraCorretor",
        de_equipe.name AS "deEquipe",
        para_equipe.name AS "paraEquipe"
      FROM leads l
      LEFT JOIN lead_reatribuicoes r
        ON r."leadId" = l.id AND r."tenantId" = l."tenantId"
      LEFT JOIN users actor ON actor.id = r."actorId"
      LEFT JOIN LATERAL (
        SELECT u.name AS nome, u.role::text AS role
        FROM triagem_events te
        JOIN users u ON u.id = te."autorId"
        WHERE r."actorId" IS NULL
          AND r.acao::text NOT IN ('roleta', 'redistribuicao')
          AND te."leadId" = r."leadId"
          AND te."createdAt" BETWEEN r."createdAt" - INTERVAL '3 minutes'
                                 AND r."createdAt" + INTERVAL '3 minutes'
          AND (
            te.texto ILIKE '%reatribuiu%'
            OR te.texto ILIKE '%desvinculou%'
            OR te.texto ILIKE '%pegou o lead%'
          )
        ORDER BY ABS(EXTRACT(EPOCH FROM (te."createdAt" - r."createdAt")))
        LIMIT 1
      ) relato ON true
      LEFT JOIN users de_corretor ON de_corretor.id = r."fromCorretorId"
      LEFT JOIN users para_corretor ON para_corretor.id = r."toCorretorId"
      LEFT JOIN equipes de_equipe ON de_equipe.id = r."fromEquipeId"
      LEFT JOIN equipes para_equipe ON para_equipe.id = r."toEquipeId"
      WHERE l.id = ${id} AND l."tenantId" = ${tenantId}
      ORDER BY r."createdAt" ASC NULLS LAST
    `;
    if (rows.length === 0) {
      throw new NotFoundException('Lead não encontrado.');
    }
    const cadastradoEm = rows[0].cadastradoEm;
    return {
      leadId: id,
      cadastradoEm,
      itens: rows
        .filter((row) => row.id)
        .map((row) => ({
          id: row.id,
          acao: row.acao,
          criadoEm: row.criadoEm,
          ator: row.ator,
          atorPerfil: row.atorPerfil,
          deCorretor: row.deCorretor,
          paraCorretor: row.paraCorretor,
          deEquipe: row.deEquipe,
          paraEquipe: row.paraEquipe,
        })),
    };
  }

  // --- Helpers de RBAC ---

  private canManageRetrabalho(requester: AuthenticatedUser): boolean {
    return (
      requester.role === Role.admin ||
      requester.role === Role.super_admin ||
      requester.role === Role.gerente
    );
  }

  private async recordReatribuicaoHistorico(params: {
    leadId: string;
    tenantId: string;
    autorId: string;
    autorNome: string;
    fromCorretorId: string | null;
    toCorretorId: string | null;
    fromEquipeId?: string | null;
    toEquipeId?: string | null;
    retrabalho: boolean;
    cacaLead?: boolean;
  }) {
    const ids = [params.fromCorretorId, params.toCorretorId].filter(
      (id): id is string => Boolean(id),
    );
    const users =
      ids.length === 0
        ? []
        : await this.prisma.user.findMany({
            where: { id: { in: ids } },
            select: { id: true, name: true, equipeId: true },
          });
    const nameById = new Map(users.map((u) => [u.id, u.name]));
    const equipeById = new Map(users.map((u) => [u.id, u.equipeId]));
    const from = params.fromCorretorId
      ? (nameById.get(params.fromCorretorId) ?? 'corretor anterior')
      : 'sem corretor';
    const to = params.toCorretorId
      ? (nameById.get(params.toCorretorId) ?? 'novo corretor')
      : 'sem corretor';
    const origem = params.retrabalho
      ? TriagemOrigem.retrabalho
      : params.cacaLead
        ? TriagemOrigem.caca_lead
        : TriagemOrigem.manual;
    const acao = params.cacaLead ? 'pegou' : 'reatribuiu';
    const prefix = params.retrabalho
      ? 'Retrabalho: '
      : params.cacaLead
        ? 'Caça-lead: '
        : '';
    const fromEquipeId =
      params.fromEquipeId ??
      (params.fromCorretorId
        ? (equipeById.get(params.fromCorretorId) ?? null)
        : null);
    const toEquipeId =
      params.toEquipeId ??
      (params.toCorretorId
        ? (equipeById.get(params.toCorretorId) ?? null)
        : null);
    await this.prisma.$transaction([
      this.prisma.triagemEvent.create({
        data: {
          leadId: params.leadId,
          autorId: params.autorId,
          texto: `${prefix}${params.autorNome} ${acao} o lead de "${from}" para "${to}". O histórico de triagem anterior permanece neste lead.`,
          origem,
        },
      }),
      this.prisma.leadReatribuicao.create({
        data: {
          tenantId: params.tenantId,
          leadId: params.leadId,
          acao: params.cacaLead
            ? LeadAtribuicaoAcao.caca
            : fromEquipeId !== toEquipeId &&
                params.fromCorretorId === params.toCorretorId
              ? LeadAtribuicaoAcao.troca_equipe
              : LeadAtribuicaoAcao.reatribuicao,
          actorId: params.autorId,
          fromCorretorId: params.fromCorretorId,
          fromEquipeId,
          toCorretorId: params.toCorretorId,
          toEquipeId,
          origem,
        },
      }),
    ]);
  }

  private isCorretor(requester: AuthenticatedUser): boolean {
    return isCorretorLike(requester.role);
  }

  private assertPodePegarCacaLead(requester: AuthenticatedUser) {
    if (
      requester.role !== Role.admin &&
      requester.role !== Role.gerente &&
      requester.role !== Role.corretor &&
      requester.role !== Role.treinee
    ) {
      throw new ForbiddenException(
        'Somente corretor, gerente ou admin podem pegar um lead do Caça-lead.',
      );
    }
  }

  private async assertCacaLeadAtivo(tenantId: string) {
    const select = {
      atrasoLiberacaoAtiva: true,
      atrasoLiberacaoDestino: true,
    } as const;
    const funil =
      (await this.prisma.funil.findFirst({
        where: { tenantId, tipo: FunilTipo.comercial, ativo: true },
        select,
      })) ??
      (await this.prisma.funil.findFirst({
        where: { tenantId, tipo: FunilTipo.comercial },
        orderBy: { updatedAt: 'desc' },
        select,
      }));
    if (
      !funil?.atrasoLiberacaoAtiva ||
      funil.atrasoLiberacaoDestino !== AtrasoLiberacaoDestino.caca_lead
    ) {
      throw new ForbiddenException(
        'O Caça-lead está desativado neste tenant.',
      );
    }
  }

  private async poolAdminWhere(
    tenantId: string,
  ): Promise<Prisma.LeadWhereInput> {
    const bloqueadosSlugs = (
      await this.monitoramento.loadFunilContext(tenantId)
    ).redistribuicaoBloqueadaSlugs ?? [];
    return {
      tenantId,
      tipo: ContatoTipo.lead,
      baseFria: false,
      perdidoAt: null,
      corretorId: null,
      equipeId: null,
      ...excludeVendaOuVgvWhere(bloqueadosSlugs),
    };
  }

  /** Pool do admin, ou só os IDs marcados na lista (na ordem da seleção). */
  private async leadsParaDistribuir(
    tenantId: string,
    poolWhere: Prisma.LeadWhereInput,
    leadIds: string[],
    take?: number,
  ): Promise<
    Array<{
      id: string;
      origem: string | null;
      origemAtrasoLiberacao: AtrasoLiberacaoDestino | null;
      corretorId: string | null;
      equipeId: string | null;
      metaLink: {
        campaignId: string | null;
        campaignName: string | null;
        formName: string | null;
      } | null;
    }>
  > {
    if (leadIds.length > 0) {
      const bloqueadosSlugs = (
        await this.monitoramento.loadFunilContext(tenantId)
      ).redistribuicaoBloqueadaSlugs ?? [];
      const found = await this.prisma.lead.findMany({
        where: {
          tenantId,
          id: { in: leadIds },
          tipo: ContatoTipo.lead,
          perdidoAt: null,
          ...excludeVendaOuVgvWhere(bloqueadosSlugs),
        },
        select: {
          id: true,
          origem: true,
          origemAtrasoLiberacao: true,
          corretorId: true,
          equipeId: true,
          metaLink: { select: { campaignId: true, campaignName: true, formName: true } },
        },
      });
      if (found.length !== leadIds.length) {
        throw new BadRequestException(
          'Um ou mais leads selecionados não existem, já foram perdidos ou não podem ser redistribuídos.',
        );
      }
      const byId = new Map(found.map((lead) => [lead.id, lead]));
      return leadIds.map((id) => byId.get(id)!);
    }

    return this.prisma.lead.findMany({
      where: poolWhere,
      select: {
        id: true,
        origem: true,
        origemAtrasoLiberacao: true,
        corretorId: true,
        equipeId: true,
        metaLink: { select: { campaignId: true, campaignName: true, formName: true } },
      },
      orderBy: { createdAt: 'asc' },
      ...(take != null ? { take } : {}),
    });
  }

  private async assertPodeRedistribuir(tenantId: string, leadId: string) {
    const [lead, ctx] = await Promise.all([
      this.prisma.lead.findFirst({
        where: { id: leadId, tenantId },
        select: {
          stage: true,
          agendamentos: {
            where: {
              status: AgendamentoStatus.agendado,
              tipo: { not: AgendamentoTipo.bloqueio },
            },
            select: { id: true },
            take: 1,
          },
        },
      }),
      this.monitoramento.loadFunilContext(tenantId),
    ]);
    if (!lead) return;
    if (
      leadImpedeRedistribuicao({
        stage: lead.stage,
        bloqueadosSlugs: ctx.redistribuicaoBloqueadaSlugs ?? [],
        temAgendamentoAberto: lead.agendamentos.length > 0,
      })
    ) {
      throw new BadRequestException(LEAD_VENDA_OU_VGV_MESSAGE);
    }
  }

  private notifySnapshot(lead: {
    id: string;
    nome: string;
    telefone: string;
    origem: string;
    cidade: string;
    interesse?: string | null;
    corretorId: string | null;
  }): LeadNotifySnapshot & { corretorId: string | null } {
    return {
      id: lead.id,
      nome: lead.nome,
      telefone: lead.telefone,
      origem: lead.origem,
      cidade: lead.cidade,
      interesse: lead.interesse,
      corretorId: lead.corretorId,
    };
  }

  private notifyDistribuicaoCorretores(
    tenantId: string,
    actorUserId: string,
    items: Array<{
      corretorId: string;
      quantidade: number;
      primeiroLeadId: string | null;
      leadIds?: string[];
    }>,
  ) {
    for (const item of items) {
      void this.leadNotify.notifyAssignedBatch({
        tenantId,
        userId: item.corretorId,
        quantidade: item.quantidade,
        leadId: item.primeiroLeadId,
        leadIds: item.leadIds,
        actorUserId,
      });
    }
  }

  private async ensureCanAccess(
    lead: {
      corretorId: string | null;
      equipeId?: string | null;
      origemAtrasoLiberacao?: AtrasoLiberacaoDestino | null;
    },
    requester: AuthenticatedUser,
  ): Promise<void> {
    if (requester.role === Role.admin || requester.role === Role.super_admin) {
      return;
    }
    const allowed = await this.teamScope.canAccessCorretor(
      requester,
      lead.corretorId,
      lead.equipeId,
      lead.origemAtrasoLiberacao,
    );
    if (!allowed) {
      throw new NotFoundException('Lead não encontrado.');
    }
  }

  private async filterAccessibleLeadIds(
    rows: Array<{
      id: string;
      corretorId: string | null;
      equipeId: string | null;
      origemAtrasoLiberacao?: AtrasoLiberacaoDestino | null;
    }>,
    requester: AuthenticatedUser,
  ): Promise<string[]> {
    const visible = await this.teamScope.getVisibleCorretorIds(requester);
    let gerenteEquipeIds: Set<string> | null = null;
    if (requester.role === Role.gerente) {
      const equipes = await this.prisma.equipe.findMany({
        where: { gerenteId: requester.id, tenantId: requireTenantId(requester) },
        select: { id: true },
      });
      gerenteEquipeIds = new Set(equipes.map((e) => e.id));
    }

    return rows
      .filter((lead) => {
        if (
          requester.role === Role.admin ||
          requester.role === Role.super_admin
        ) {
          return true;
        }
        if (lead.origemAtrasoLiberacao === AtrasoLiberacaoDestino.retrabalho) {
          if (!this.canManageRetrabalho(requester)) return false;
          if (
            requester.role === Role.gerente &&
            lead.equipeId &&
            !gerenteEquipeIds?.has(lead.equipeId)
          ) {
            return false;
          }
          return true;
        }
        if (!lead.corretorId) {
          if (requester.role === Role.analista) {
            return true;
          }
          if (requester.role === Role.gerente) {
            if (!lead.equipeId) return true;
            return gerenteEquipeIds?.has(lead.equipeId) ?? false;
          }
          return false;
        }
        if (
          requester.role === Role.gerente &&
          lead.corretorId === requester.id
        ) {
          return true;
        }
        if (visible === null) return true;
        return visible.includes(lead.corretorId);
      })
      .map((l) => l.id);
  }

  private async ensureExistsAndAccessible(
    id: string,
    requester: AuthenticatedUser,
  ): Promise<void> {
    const tenantId = requireTenantId(requester);
    const lead = await this.prisma.lead.findFirst({
      where: { id, tenantId },
      select: {
        id: true,
        corretorId: true,
        equipeId: true,
        origemAtrasoLiberacao: true,
        perdidoAt: true,
      },
    });
    if (!lead || lead.perdidoAt) {
      throw new NotFoundException('Lead não encontrado.');
    }
    await this.ensureCanAccess(lead, requester);
  }

  /**
   * Resolve corretor + equipe para create/update.
   * - Corretor: sempre ele mesmo
   * - Admin/gerente: equipe e/ou corretor; também podem atribuir a si (carteira própria)
   */
  private async resolveAssignment(
    dto: { corretorId?: string | null; equipeId?: string | null },
    requester: AuthenticatedUser,
    tenantId: string,
  ): Promise<{ corretorId: string | null; equipeId: string | null }> {
    if (this.isCorretor(requester)) {
      const self = await this.prisma.user.findFirst({
        where: { id: requester.id, tenantId },
        select: { equipeId: true },
      });
      return {
        corretorId: requester.id,
        equipeId: self?.equipeId ?? null,
      };
    }

    let corretorId =
      dto.corretorId && dto.corretorId.trim() !== ''
        ? dto.corretorId
        : null;
    let equipeId =
      dto.equipeId && dto.equipeId.trim() !== '' ? dto.equipeId : null;

    // Sem corretor e sem equipe: lead fica sem vínculo (admin/gerente).
    // Não forçar a equipe do gerente automaticamente.

    if (corretorId) {
      await this.ensureCorretorAssignable(corretorId, requester);
      const owner = await this.prisma.user.findFirst({
        where: { id: corretorId, tenantId },
        select: { equipeId: true, role: true },
      });

      if (owner?.role === Role.gerente || owner?.role === Role.admin) {
        if (!equipeId && owner.role === Role.gerente) {
          const equipe = await this.prisma.equipe.findFirst({
            where: { gerenteId: corretorId, tenantId },
            select: { id: true },
          });
          equipeId = equipe?.id ?? owner.equipeId ?? null;
        }
      } else if (equipeId) {
        if (owner?.equipeId !== equipeId) {
          throw new BadRequestException(
            'O corretor não pertence à equipe/gerente selecionado.',
          );
        }
      } else {
        equipeId = owner?.equipeId ?? null;
      }
    } else if (equipeId) {
      await this.ensureEquipeAssignable(equipeId, requester);
    }

    return { corretorId, equipeId };
  }

  private async ensureEquipeAssignable(
    equipeId: string,
    requester: AuthenticatedUser,
  ): Promise<void> {
    const tenantId = requireTenantId(requester);
    const equipe = await this.prisma.equipe.findFirst({
      where: { id: equipeId, tenantId, status: UserStatus.ativo },
      select: { id: true, gerenteId: true },
    });
    if (!equipe) {
      throw new BadRequestException(
        'Equipe informada não existe ou está inativa.',
      );
    }
    // Admin e gerente podem enviar leads a qualquer equipe do tenant.
  }

  private async ensureCorretorAssignable(
    corretorId: string,
    requester: AuthenticatedUser,
  ): Promise<void> {
    const tenantId = requireTenantId(requester);
    const target = await this.prisma.user.findFirst({
      where: {
        id: corretorId,
        tenantId,
        status: UserStatus.ativo,
        role: { in: [Role.corretor, Role.treinee, Role.admin, Role.gerente] },
      },
      select: { id: true, role: true },
    });
    if (!target) {
      throw new BadRequestException(
        'Responsável informado não existe ou está inativo.',
      );
    }

    // Admin/gerente atribuindo a si mesmos (carteira própria).
    if (
      (requester.role === Role.admin || requester.role === Role.gerente) &&
      corretorId === requester.id
    ) {
      return;
    }

    // Admin: qualquer corretor/admin/gerente do tenant.
    if (requester.role === Role.admin) {
      return;
    }

    // Gerente: corretores, treinees, gerentes, administradores ou a si.
    if (requester.role === Role.gerente) {
      if (
        !isCorretorLike(target.role) &&
        target.role !== Role.gerente &&
        target.role !== Role.admin
      ) {
        throw new ForbiddenException(
          'Você só pode atribuir leads a corretores, treinees, gerentes, administradores ou a si mesmo.',
        );
      }
      return;
    }

    const allowed = await this.teamScope.canAccessCorretor(
      requester,
      corretorId,
    );
    if (!allowed) {
      throw new ForbiddenException(
        'Você só pode atribuir leads a corretores da sua equipe.',
      );
    }
  }

  /** Garante que a etapa exista entre as etapas ativas do catálogo do funil. */
  private async ensureStageIsValid(
    tenantId: string,
    stage: string,
    funilId?: string | null,
  ): Promise<void> {
    if (funilId) {
      const etapas = await this.prisma.funilEtapa.findMany({
        where: { funilId, active: true },
        select: { slug: true },
      });
      if (etapas.length === 0) {
        throw new BadRequestException(
          'Nenhuma etapa do funil cadastrada. Configure as etapas em Configurações antes de criar ou mover leads.',
        );
      }
      if (!etapas.some((e) => e.slug === stage)) {
        throw new BadRequestException('Etapa do funil inválida.');
      }
      return;
    }
    const validStages = await this.catalog.getActiveStageSlugs(tenantId);
    if (validStages.length === 0) {
      throw new BadRequestException(
        'Nenhuma etapa do funil cadastrada. Configure as etapas em Configurações antes de criar ou mover leads.',
      );
    }
    if (!validStages.includes(stage)) {
      throw new BadRequestException('Etapa do funil inválida.');
    }
  }

  adiarPrazo(id: string, dto: AdiarPrazoDto, requester: AuthenticatedUser) {
    return this.monitoramento.adiarPrazo(id, dto, requester);
  }

  listPrazoAdiamentos(id: string, requester: AuthenticatedUser) {
    return this.monitoramento.listAdiamentos(id, requester);
  }

  listCorretoresMonitoramento(requester: AuthenticatedUser) {
    return this.monitoramento.listCorretores(requester);
  }

  syncMonitoramentoNotificacoes(requester: AuthenticatedUser) {
    return this.monitoramento.syncNotificacoes(requester);
  }

  async checkImportDuplicates(
    dto: CheckImportLeadsDto,
    requester: AuthenticatedUser,
  ) {
    const tenantId = requireTenantId(requester);
    const tipo =
      dto.tipo === 'cliente' ? ContatoTipo.cliente : ContatoTipo.lead;
    const existing = await this.loadImportExistingIndex(tenantId, tipo);
    const kindLabel = tipo === ContatoTipo.cliente ? 'cliente' : 'lead';
    const phones: Record<string, string> = {};
    const emails: Record<string, string> = {};
    for (const raw of dto.telefones ?? []) {
      const key = nationalPhoneKey(raw);
      const nome = key ? existing.phone.get(key) : undefined;
      if (key && nome) phones[key] = nome;
    }
    for (const raw of dto.emails ?? []) {
      const key = raw.trim().toLowerCase();
      if (isSyntheticEmail(key)) continue;
      const nome = existing.email.get(key);
      if (nome) emails[key] = nome;
    }
    return { tipo: kindLabel, phones, emails };
  }

  private async leadFrioPorTelefone(tenantId: string, telefone: string) {
    const key = nationalPhoneKey(telefone);
    if (!key) return null;
    const rows = await this.prisma.lead.findMany({
      where: {
        tenantId,
        baseFria: true,
        perdidoAt: null,
        tipo: ContatoTipo.lead,
      },
      select: { id: true, telefone: true },
    });
    return rows.find((row) => nationalPhoneKey(row.telefone) === key) ?? null;
  }

  /**
   * Cadastro com telefone que já está na base fria tira o lead de lá
   * e entrega para quem tentou criar (ou para o corretor escolhido no formulário).
   */
  private async adotarLeadFrio(
    id: string,
    dto: CreateLeadDto,
    requester: AuthenticatedUser,
    tenantId: string,
    assignment: { corretorId: string | null; equipeId: string | null },
    stage: string,
    funilId: string,
  ): Promise<LeadEntity> {
    let corretorId = assignment.corretorId;
    let equipeId = assignment.equipeId;
    if (!corretorId) {
      corretorId = requester.id;
      const self = await this.prisma.user.findFirst({
        where: { id: requester.id, tenantId },
        select: { equipeId: true, role: true },
      });
      equipeId = self?.equipeId ?? null;
      if (self?.role === Role.gerente) {
        const equipe = await this.prisma.equipe.findFirst({
          where: { gerenteId: requester.id, tenantId },
          select: { id: true },
        });
        equipeId = equipe?.id ?? equipeId;
      }
    }
    const telefone = dto.telefone.trim();
    const phoneDigits = telefone.replace(/\D/g, '');
    const emailRaw = dto.email?.trim().toLowerCase() || '';
    const email =
      emailRaw ||
      `contato.${phoneDigits || Date.now()}@sem-email.local`;
    const prospeccao = sanitizeProspeccao(dto.prospeccao);
    const timing = await this.monitoramento.stageChangeData(
      tenantId,
      stage,
      new Date(),
      funilId,
    );
    const updated = await this.prisma.lead.update({
      where: { id },
      data: {
        nome: dto.nome.trim(),
        telefone,
        email,
        origem: dto.origem?.trim() || '',
        interesse: dto.interesse,
        categoria: dto.categoria || null,
        cidade: dto.cidade.trim(),
        bairro: dto.bairro.trim(),
        stage,
        funilId,
        prioridade: dto.prioridade ?? 'Média',
        renda: dto.renda ?? null,
        tipoRenda: dto.tipoRenda?.trim() || null,
        estadoCivil: dto.estadoCivil?.trim() || null,
        cpf: dto.cpf?.trim() || null,
        rg: dto.rg?.trim() || null,
        endereco: dto.endereco?.trim() || null,
        cep: dto.cep?.trim() || null,
        orcamentoMax: dto.orcamentoMax ?? null,
        quartosMin: dto.quartosMin ?? null,
        vagasMin: dto.vagasMin ?? null,
        ...(prospeccao !== undefined ? { prospeccao } : {}),
        tags: dto.tags ?? [],
        corretorId,
        equipeId,
        baseFria: false,
        origemBaseFria: true,
        baseFriaEm: null,
        ...timing,
      },
      select: leadSelect,
    });
    await registrarAtribuicoes(this.prisma, [
      {
        tenantId,
        leadId: updated.id,
        acao: LeadAtribuicaoAcao.distribuicao,
        actorId: requester.id,
        toCorretorId: corretorId,
        toEquipeId: equipeId,
      },
    ]);
    await this.seedInteresses(
      updated.id,
      tenantId,
      dto.empreendimentoIds,
      dto.imovelIds,
      corretorId,
    );
    void this.leadNotify.notifyNewLead({
      tenantId,
      lead: this.notifySnapshot(updated),
      actorUserId: requester.id,
    });
    return this.decorateOne(updated, requester);
  }

  private async assertTelefoneDisponivel(
    tenantId: string,
    telefone: string,
    ignoreId?: string,
  ) {
    const key = nationalPhoneKey(telefone);
    if (!key) return;
    const rows = await this.prisma.lead.findMany({
      where: {
        tenantId,
        perdidoAt: null,
        ...(ignoreId ? { id: { not: ignoreId } } : {}),
      },
      select: { nome: true, telefone: true, tipo: true },
    });
    const duplicado = rows.find((row) => nationalPhoneKey(row.telefone) === key);
    if (!duplicado) return;
    const kind = duplicado.tipo === ContatoTipo.cliente ? 'cliente' : 'lead';
    throw new ConflictException(
      `Já existe um ${kind} com este telefone (${duplicado.nome}).`,
    );
  }

  private async loadImportExistingIndex(
    tenantId: string,
    tipo: ContatoTipo,
  ) {
    const rows = await this.prisma.lead.findMany({
      where: { tenantId, perdidoAt: null },
      select: { nome: true, telefone: true, email: true, tipo: true },
    });
    const phone = new Map<string, string>();
    const email = new Map<string, string>();
    for (const row of rows) {
      const phoneKey = nationalPhoneKey(row.telefone);
      if (phoneKey && !phone.has(phoneKey)) phone.set(phoneKey, row.nome);
      if (row.tipo !== tipo) continue;
      const emailKey = row.email.trim().toLowerCase();
      if (!isSyntheticEmail(emailKey) && !email.has(emailKey)) {
        email.set(emailKey, row.nome);
      }
    }
    return { phone, email };
  }

  private parseInteresseStatus(
    raw: string | undefined,
    fallback: InteresseEmpreendimentoStatus | 'ativo',
  ): InteresseEmpreendimentoStatus {
    if (raw === 'pausado') return InteresseEmpreendimentoStatus.pausado;
    if (raw === 'convertido') return InteresseEmpreendimentoStatus.convertido;
    if (raw === 'descartado') return InteresseEmpreendimentoStatus.descartado;
    if (raw === 'ativo') return InteresseEmpreendimentoStatus.ativo;
    return fallback === 'ativo'
      ? InteresseEmpreendimentoStatus.ativo
      : fallback;
  }

  private async assertEmpreendimentoNoTenant(
    tenantId: string,
    empreendimentoId: string,
  ) {
    const emp = await this.prisma.empreendimento.findFirst({
      where: { id: empreendimentoId, tenantId },
      select: { id: true },
    });
    if (!emp) {
      throw new BadRequestException('Empreendimento não encontrado.');
    }
  }

  private async assertImovelNoTenant(tenantId: string, imovelId: string) {
    const imovel = await this.prisma.imovel.findFirst({
      where: { id: imovelId, tenantId },
      select: { id: true },
    });
    if (!imovel) {
      throw new BadRequestException('Imóvel não encontrado.');
    }
  }

  private async seedInteresses(
    leadId: string,
    tenantId: string,
    empreendimentoIds: string[] | undefined,
    imovelIds: string[] | undefined,
    corretorId: string | null,
  ) {
    const empIds = [...new Set((empreendimentoIds ?? []).filter(Boolean))];
    const capIds = [...new Set((imovelIds ?? []).filter(Boolean))];
    if (!empIds.length && !capIds.length) return;
    if (empIds.length) {
      const found = await this.prisma.empreendimento.findMany({
        where: { id: { in: empIds }, tenantId },
        select: { id: true },
      });
      if (found.length !== empIds.length) {
        throw new BadRequestException('Um ou mais empreendimentos são inválidos.');
      }
    }
    if (capIds.length) {
      const found = await this.prisma.imovel.findMany({
        where: { id: { in: capIds }, tenantId },
        select: { id: true },
      });
      if (found.length !== capIds.length) {
        throw new BadRequestException('Um ou mais imóveis são inválidos.');
      }
    }
    const now = new Date();
    await this.prisma.leadEmpreendimentoInteresse.createMany({
      data: [
        ...empIds.map((empreendimentoId) => ({
          tenantId,
          leadId,
          empreendimentoId,
          imovelId: null as string | null,
          status: InteresseEmpreendimentoStatus.ativo,
          corretorId,
          dataInteresse: now,
          ultimaInteracao: now,
        })),
        ...capIds.map((imovelId) => ({
          tenantId,
          leadId,
          empreendimentoId: null as string | null,
          imovelId,
          status: InteresseEmpreendimentoStatus.ativo,
          corretorId,
          dataInteresse: now,
          ultimaInteracao: now,
        })),
      ],
      skipDuplicates: true,
    });
    await this.syncLeadEmpreendimentoPrincipal(leadId, tenantId);
  }

  private async upsertInteresseAtivo(
    leadId: string,
    tenantId: string,
    empreendimentoId: string,
    corretorId: string | null,
  ) {
    const now = new Date();
    await this.prisma.leadEmpreendimentoInteresse.upsert({
      where: {
        leadId_empreendimentoId: { leadId, empreendimentoId },
      },
      create: {
        tenantId,
        leadId,
        empreendimentoId,
        status: InteresseEmpreendimentoStatus.ativo,
        corretorId,
        dataInteresse: now,
        ultimaInteracao: now,
      },
      update: {
        status: InteresseEmpreendimentoStatus.ativo,
        removidoEm: null,
        ultimaInteracao: now,
        corretorId: corretorId ?? undefined,
      },
    });
  }

  private async syncLeadEmpreendimentoPrincipal(
    leadId: string,
    tenantId: string,
  ) {
    const current = await this.prisma.lead.findFirst({
      where: { id: leadId, tenantId },
      select: { empreendimentoId: true },
    });
    const ativo = await this.prisma.leadEmpreendimentoInteresse.findFirst({
      where: {
        leadId,
        tenantId,
        removidoEm: null,
        status: {
          in: [
            InteresseEmpreendimentoStatus.ativo,
            InteresseEmpreendimentoStatus.pausado,
            InteresseEmpreendimentoStatus.convertido,
          ],
        },
      },
      orderBy: { dataInteresse: 'desc' },
      select: { empreendimentoId: true },
    });
    const nextId = ativo?.empreendimentoId ?? null;
    if (current?.empreendimentoId === nextId) return;
    await this.prisma.lead.update({
      where: { id: leadId },
      data: { empreendimentoId: nextId },
    });
  }

  async getWhatsappChat(
    id: string,
    requester: AuthenticatedUser,
  ): Promise<{
    available: boolean;
    reason?: 'not_linked' | 'not_configured' | 'ozap_error';
    error?: string;
    chatId: string | null;
    messages: OzapChatMessage[];
  }> {
    await this.findOne(id, requester);
    const tenantId = requireTenantId(requester);
    const ozap = await this.prisma.tenantOzapConnection.findFirst({
      where: { tenantId, ativo: true },
      select: { id: true },
    });
    if (!ozap) {
      return {
        available: false,
        reason: 'not_configured',
        chatId: null,
        messages: [],
      };
    }
    const link = await this.prisma.leadOzapLink.findUnique({
      where: { leadId: id },
      select: { instanceId: true, chatId: true },
    });
    if (!link) {
      return {
        available: false,
        reason: 'not_linked',
        chatId: null,
        messages: [],
      };
    }
    const ozapKey = await this.ozapKeyForInstance(link.instanceId);
    if (!ozapKey) {
      return {
        available: false,
        reason: 'not_configured',
        chatId: link.chatId,
        messages: [],
      };
    }
    try {
      const messages = await this.ozapApi.listMessages({
        instanceId: link.instanceId,
        chatId: link.chatId,
        apiKey: ozapKey,
      });
      return {
        available: true,
        chatId: link.chatId,
        messages: messages.map((message) => ({
          ...message,
          mediaUrl: this.ozapApi.clientMediaUrl(message.mediaUrl),
        })),
      };
    } catch (error) {
      const message =
        error instanceof OzapApiError
          ? error.message
          : 'Não foi possível ler o WhatsApp no OZap.';
      return {
        available: false,
        reason: 'ozap_error',
        error: message,
        chatId: link.chatId,
        messages: [],
      };
    }
  }

  async sendWhatsappChat(
    id: string,
    content: string,
    requester: AuthenticatedUser,
  ): Promise<{ ok: true }> {
    if (!canSendWhatsappInbox(requester)) {
      throw new ForbiddenException(
        'Seu perfil não pode enviar mensagens no WhatsApp.',
      );
    }
    await this.findOne(id, requester);
    const tenantId = requireTenantId(requester);
    const ozap = await this.prisma.tenantOzapConnection.findFirst({
      where: { tenantId, ativo: true },
      select: { id: true },
    });
    if (!ozap) {
      throw new ServiceUnavailableException(
        'A imobiliária ainda não tem instância WhatsApp conectada.',
      );
    }
    const text = content.trim();
    if (!text) {
      throw new BadRequestException('Informe a mensagem.');
    }
    const link = await this.prisma.leadOzapLink.findUnique({
      where: { leadId: id },
      select: { instanceId: true, chatId: true },
    });
    if (!link) {
      throw new NotFoundException(
        'Este lead ainda não tem conversa da IA no WhatsApp.',
      );
    }
    const ozapKey = await this.ozapKeyForInstance(link.instanceId);
    if (!ozapKey) {
      throw new ServiceUnavailableException(
        'Cadastre a chave da API OZap nesta imobiliária.',
      );
    }
    try {
      await this.ozapApi.sendChatText({
        instanceId: link.instanceId,
        chatId: link.chatId,
        text,
        apiKey: ozapKey,
      });
      return { ok: true };
    } catch (error) {
      this.throwOzap(error);
    }
  }

  private async ozapKeyForInstance(instanceId: number) {
    const connection = await this.prisma.tenantOzapConnection.findFirst({
      where: { instanceId, ativo: true },
      select: { ozapApiKey: true },
    });
    return this.ozapApi.keyFromStored(connection?.ozapApiKey);
  }

  private throwOzap(error: unknown): never {
    if (error instanceof OzapApiError) {
      throw new ServiceUnavailableException(error.message);
    }
    throw error;
  }

  private async decorateOne(
    lead: LeadEntity,
    requester: AuthenticatedUser,
  ): Promise<LeadWithMonitoramento> {
    const tenantId = requireTenantId(requester);
    const loaded =
      (await this.prisma.lead.findFirst({
        where: { id: lead.id, tenantId },
        select: leadSelect,
      })) ?? lead;
    const [fresh] = await hydrateLeadAquisicao(this.prisma, [loaded]);
    const ctx = await this.monitoramento.loadFunilContext(tenantId);
    const decorated = await this.monitoramento.decorateLeadWithTarefas(
      fresh,
      ctx,
      requester,
    );
    const latest = await this.prisma.documentacao.findFirst({
      where: { tenantId, leadId: fresh.id },
      orderBy: { updatedAt: 'desc' },
      select: { status1: true, status2: true, vgv: true },
    });
    return {
      ...decorated,
      documentacaoStatus1:
        latest?.status1 ?? fresh.documentacoes?.[0]?.status1 ?? null,
      documentacaoStatus2:
        latest?.status2 ?? fresh.documentacoes?.[0]?.status2 ?? null,
      documentacaoVgv: latest?.vgv ?? fresh.documentacoes?.[0]?.vgv ?? null,
      podeRedistribuir: !leadImpedeRedistribuicao({
        stage: fresh.stage,
        bloqueadosSlugs: ctx.redistribuicaoBloqueadaSlugs ?? [],
        temAgendamentoAberto: (fresh.agendamentos?.length ?? 0) > 0,
      }),
    };
  }
}
