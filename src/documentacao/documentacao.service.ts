import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import {
  CatalogType,
  ContatoTipo,
  FunilEtapaPapel,
  FunilTipo,
  Prisma,
  Role,
  UserStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { parseUserCodigo } from '../common/utils/user-codigo';
import { nextConstrutoraCodigo } from '../common/utils/construtora-codigo';
import { hasModuleVerb } from '../common/utils/user-permissions';
import { TeamScopeService } from '../equipes/team-scope.service';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import {
  canonicalizeStatus2,
  documentacaoOperacionalWhere,
  documentacaoVinculadaAoCorretorWhere,
  isStatusAnalise,
  isStatusVendido,
  status2Group,
} from '../common/utils/documentacao-status';
import { requireTenantId } from '../common/utils/tenant';
import {
  applyPlanoModules,
  FICHA_ANALISE_GUIADA_KEY,
  VENDA_DIRETA_FUNIL_KEY,
} from '../tenants/tenant-plan';
import { canImportVendasPlanilha, hasUserModule } from '../common/utils/user-permissions';
import { prismaTableOrderBy } from '../common/utils/table-sort';
import { imovelTitulo } from '../captacao/captacao.constants';
import { FinanceiroService } from '../financeiro/financeiro.service';
import { CreateDocumentacaoDto } from './dto/create-documentacao.dto';
import { UpdateDocumentacaoDto } from './dto/update-documentacao.dto';
import { QueryDocumentacaoDto } from './dto/query-documentacao.dto';
import { RegistrarVendaFunilDto } from './dto/registrar-venda-funil.dto';
import { ImportVendasDto } from './dto/import-vendas.dto';
import {
  normalizarParticipantesVenda,
  principaisDaParticipacao,
  validarParticipantesVenda,
  type ParticipanteVendaInput,
} from './venda-participacao.util';

const userMini = {
  select: { id: true, name: true, cor: true, role: true },
} as const;

const JORNADA_ETAPAS = [
  'contrato',
  'assinatura',
  'obra',
  'chaves',
  'posVenda',
] as const;

function jornadaSanitizada(valor: Record<string, string | null>) {
  const limpa: Record<string, string | null> = {};
  for (const etapa of JORNADA_ETAPAS) {
    const data = valor[etapa];
    if (data == null || data === '') {
      limpa[etapa] = null;
      continue;
    }
    const instante = new Date(data);
    limpa[etapa] = Number.isNaN(instante.getTime()) ? null : instante.toISOString();
  }
  return limpa;
}

const docSelect = {
  id: true,
  leadId: true,
  tipoContato: true,
  stageSituacao: true,
  nome: true,
  construtoraId: true,
  empreendimentoId: true,
  fonte: true,
  origem: true,
  proprietarioId: true,
  interessadoId: true,
  matricula: true,
  status1: true,
  status2: true,
  corretorId: true,
  gerenteId: true,
  dataAnalise: true,
  dataVenda: true,
  vgv: true,
  propostaId: true,
  vendaSemProposta: true,
  obs: true,
  temEntrada: true,
  valorEntrada: true,
  temFgts: true,
  valorFgts: true,
  temDependente: true,
  jornada: true,
  createdAt: true,
  updatedAt: true,
  autor: userMini,
  construtora: { select: { id: true, nome: true, cor: true } },
  empreendimento: { select: { id: true, nome: true, cidade: true, cor: true, previsaoEntrega: true } },
  corretor: userMini,
  gerente: userMini,
  proposta: {
    select: { id: true, codigo: true, valor: true, status: true, clienteNome: true },
  },
  lead: {
    select: {
      id: true,
      tipo: true,
      nome: true,
      stage: true,
      origem: true,
      corretorId: true,
      corretor: userMini,
    },
  },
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
          equipe: { select: { id: true, name: true, gerenteId: true } },
        },
      },
    },
  },
} as const;

function parseOptionalDate(value?: string | null): Date | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const raw = value.trim();
  // Meia-noite UTC em YYYY-MM-DD desloca o dia 1º para o mês anterior
  // na janela BRT do dashboard; meio-dia UTC mantém o dia civil.
  const date = /^\d{4}-\d{2}-\d{2}$/.test(raw)
    ? new Date(`${raw}T12:00:00.000Z`)
    : new Date(raw);
  if (Number.isNaN(date.getTime())) return null;
  return date;
}

function parseOptionalCreatedAt(value?: string | null): Date | null {
  if (value === undefined || value === null || value === '') return null;
  const raw = value.trim();
  const date =
    /^\d{4}-\d{2}-\d{2}$/.test(raw)
      ? new Date(`${raw}T12:00:00.000Z`)
      : new Date(raw);
  if (Number.isNaN(date.getTime())) return null;
  return date;
}

function todayCivilDate(): Date | null {
  return (
    parseOptionalDate(new Date().toISOString().slice(0, 10)) ?? null
  );
}

function todayDateOnly(): Date {
  return todayCivilDate() ?? new Date();
}

function status2QuandoTemVgv(
  status2: string,
  vgv: number | null | undefined,
): string {
  if (vgv == null || vgv <= 0) return status2;
  if (isStatusVendido(status2)) return status2;
  const grupo = status2Group(status2);
  if (!grupo || grupo === 'andamento') {
    return canonicalizeStatus2('Vendido');
  }
  return status2;
}

@Injectable()
export class DocumentacaoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly teamScope: TeamScopeService,
    @Optional()
    @Inject(forwardRef(() => FinanceiroService))
    private readonly financeiro?: FinanceiroService,
  ) {}

  async list(query: QueryDocumentacaoDto, requester: AuthenticatedUser) {
    const tenantId = requireTenantId(requester);
    const visibility = await this.buildVisibilityWhere(requester);

    // A ficha aparece mesmo sem lead e mesmo se o card do funil sumiu.
    const andFilters: Prisma.DocumentacaoWhereInput[] = [];
    if (!query.incluirComissoes) {
      andFilters.push(documentacaoOperacionalWhere());
    }
    if (Object.keys(visibility).length > 0) {
      andFilters.push(visibility);
    }

    if (query.corretorId && requester.role === Role.admin) {
      andFilters.push(documentacaoVinculadaAoCorretorWhere(query.corretorId));
    }

    return this.prisma.documentacao.findMany({
      where: {
        tenantId,
        ...(andFilters.length > 0 ? { AND: andFilters } : {}),
      },
      select: docSelect,
      orderBy: prismaTableOrderBy(query.sort, 'nome'),
    });
  }

  async findOne(id: string, requester: AuthenticatedUser) {
    const tenantId = requireTenantId(requester);
    await this.assertCanView(id, tenantId, requester);
    const doc = await this.prisma.documentacao.findFirst({
      where: { id, tenantId },
      select: docSelect,
    });
    if (!doc) {
      throw new NotFoundException('Documentação não encontrada.');
    }
    return doc;
  }

  /**
   * Usuários ativos para o select de crédito na ficha.
   * Admin/analista/gerente/treinee: corretores, treinees e gerentes.
   * Corretor: apenas o próprio.
   */
  async listCorretores(requester: AuthenticatedUser) {
    const tenantId = requireTenantId(requester);

    const select = {
      id: true,
      name: true,
      role: true,
      cor: true,
      comissaoPercentual: true,
      equipe: {
        select: {
          gerenteId: true,
          gerente: { select: { id: true, name: true, comissaoPercentual: true } },
        },
      },
    } as const;

    const mapRow = (u: {
      id: string;
      name: string;
      role: Role;
      cor: string | null;
      comissaoPercentual: { toString(): string } | null;
      equipe: {
        gerenteId: string;
        gerente: {
          id: string;
          name: string;
          comissaoPercentual: { toString(): string } | null;
        } | null;
      } | null;
    }) => ({
      id: u.id,
      name: u.name,
      role: u.role,
      cor: u.cor,
      comissaoPercentual:
        u.comissaoPercentual == null ? null : Number(u.comissaoPercentual),
      gerenteId: u.equipe?.gerenteId ?? null,
      gerente: u.equipe?.gerente
        ? {
            id: u.equipe.gerente.id,
            name: u.equipe.gerente.name,
            comissaoPercentual:
              u.equipe.gerente.comissaoPercentual == null
                ? null
                : Number(u.equipe.gerente.comissaoPercentual),
          }
        : null,
    });

    if (requester.role === Role.corretor) {
      const self = await this.prisma.user.findFirst({
        where: { id: requester.id, tenantId, status: UserStatus.ativo },
        select,
      });
      return self ? [mapRow(self)] : [];
    }

    if (requester.role === Role.gerente) {
      const visibleIds =
        (await this.teamScope.getVisibleCorretorIds(requester)) ?? [];
      const rows = await this.prisma.user.findMany({
        where: {
          tenantId,
          status: UserStatus.ativo,
          id: { in: visibleIds },
          role: { in: [Role.corretor, Role.treinee, Role.gerente] },
        },
        select,
        orderBy: { name: 'asc' },
      });
      return rows.map(mapRow);
    }

    const rows = await this.prisma.user.findMany({
      where: {
        tenantId,
        status: UserStatus.ativo,
        role: { in: [Role.corretor, Role.treinee, Role.gerente] },
      },
      select,
      orderBy: { name: 'asc' },
    });
    return rows.map(mapRow);
  }

  private async resolvePropostaId(tenantId: string, propostaId?: string | null) {
    if (!propostaId) return null;
    const proposta = await this.prisma.proposta.findFirst({
      where: { id: propostaId, tenantId },
      select: { id: true },
    });
    if (!proposta) {
      throw new BadRequestException('Proposta não encontrada.');
    }
    return proposta.id;
  }

  private vendaSemPropostaPronta = false;

  private async garantirVendaSemProposta() {
    if (this.vendaSemPropostaPronta) return;
    await this.prisma.$executeRawUnsafe(
      `ALTER TABLE "documentacoes" ADD COLUMN IF NOT EXISTS "vendaSemProposta" BOOLEAN NOT NULL DEFAULT false`,
    );
    this.vendaSemPropostaPronta = true;
  }

  private exigirPropostaNaVenda(
    vgv: number | null | undefined,
    dataVenda: Date | string | null | undefined,
    propostaId: string | null | undefined,
    vendaSemProposta?: boolean,
  ) {
    if (vendaSemProposta) return;
    if (vgv != null && vgv > 0 && dataVenda && !propostaId) {
      throw new BadRequestException(
        'Vincule uma proposta para lançar a venda com VGV e data de venda.',
      );
    }
  }

  async create(dto: CreateDocumentacaoDto, requester: AuthenticatedUser) {
    const guided = await this.fichaGuiadaAtiva(requester);
    const criarLiberado = hasModuleVerb(
      requester.role,
      requester.permissions,
      'documentacao',
      'create',
    );
    const criarExplicito =
      requester.permissions?.actions?.['documentacao.create'] === true;
    if (!guided && !criarLiberado) {
      throw new ForbiddenException(
        'Você não tem permissão para cadastrar documentação.',
      );
    }
    if (
      requester.role === Role.corretor &&
      !guided &&
      !criarExplicito
    ) {
      throw new ForbiddenException(
        'Corretores não cadastram documentação. Encaminhe o lead para análise.',
      );
    }
    const tenantId = requireTenantId(requester);

    const corretorId = dto.corretorId
      ? await this.resolveCreditCorretorId(dto.corretorId, tenantId)
      : null;
    let gerenteId = dto.gerenteId ?? null;
    if (!gerenteId && corretorId === requester.id && requester.role === Role.gerente) {
      gerenteId = requester.id;
    } else if (!gerenteId && corretorId) {
      gerenteId = await this.resolveGerenteOfCorretor(corretorId, tenantId);
    }
    if (!gerenteId && requester.role === Role.gerente) {
      gerenteId = requester.id;
    }

    const fonte = await this.resolveCatalogLabel(
      tenantId,
      CatalogType.documentacao_fonte,
      dto.fonte,
      'Fonte',
    );
    const status1 = await this.resolveCatalogLabel(
      tenantId,
      CatalogType.documentacao_status1,
      dto.status1,
      'Status 1',
    );
    const parsedAnalise = parseOptionalDate(dto.dataAnalise);
    const dataAnalise =
      parsedAnalise ?? (isStatusAnalise(status1) ? todayDateOnly() : null);

    const status2 = status2QuandoTemVgv(
      await this.resolveCatalogLabel(
        tenantId,
        CatalogType.documentacao_status2,
        dto.status2,
        'Status 2',
      ),
      dto.vgv,
    );
    const createdAt = parseOptionalCreatedAt(dto.createdAt);
    const linked = await this.resolveLinkedLead(tenantId, dto.leadId);
    const propostaId = await this.resolvePropostaId(tenantId, dto.propostaId);
    const dataVenda =
      parseOptionalDate(dto.dataVenda) ??
      (isStatusVendido(status2) ? todayCivilDate() : null);
    this.exigirPropostaNaVenda(
      dto.vgv ?? null,
      dataVenda,
      propostaId,
      dto.vendaSemProposta,
    );

    await this.garantirVendaSemProposta();
    const created = await this.prisma.documentacao.create({
      data: {
        tenantId,
        autorId: requester.id,
        leadId: linked?.id ?? null,
        tipoContato: linked?.tipo ?? ContatoTipo.lead,
        stageSituacao: linked?.stage ?? '',
        nome: dto.nome.trim(),
        construtoraId: dto.construtoraId || null,
        empreendimentoId: dto.empreendimentoId || null,
        fonte,
        origem: dto.origem === 'usado' ? 'usado' : 'lancamento',
        proprietarioId: dto.proprietarioId || null,
        interessadoId: dto.interessadoId || null,
        matricula: dto.matricula?.trim() || '',
        status1,
        status2,
        corretorId,
        gerenteId,
        dataAnalise,
        dataVenda,
        vgv: dto.vgv ?? null,
        propostaId,
        vendaSemProposta: dto.vendaSemProposta ?? false,
        obs: dto.obs?.trim() || null,
        temEntrada: dto.temEntrada ?? false,
        valorEntrada: dto.temEntrada ? (dto.valorEntrada ?? null) : null,
        temFgts: dto.temFgts ?? false,
        valorFgts: dto.temFgts ? (dto.valorFgts ?? null) : null,
        temDependente: dto.temDependente ?? false,
        ...(createdAt ? { createdAt } : {}),
      },
      select: docSelect,
    });
    if (created.leadId) {
      await this.syncLeadDocumentacaoTags(created.leadId, tenantId);
    }
    if (dto.participantes?.length) {
      return this.salvarParticipantes(created.id, tenantId, dto.participantes);
    }
    return created;
  }

  async importarVendas(dto: ImportVendasDto, requester: AuthenticatedUser) {
    if (!canImportVendasPlanilha(requester.role, requester.permissions)) {
      throw new ForbiddenException(
        'Você não tem permissão para importar a planilha de vendas.',
      );
    }
    const tenantId = requireTenantId(requester);
    const norm = (value: string) =>
      value
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/\p{M}/gu, '');

    const [users, equipes, construtoras, empreendimentos, funil] = await Promise.all([
      this.prisma.user.findMany({
        where: { tenantId, status: UserStatus.ativo },
        select: { id: true, name: true, role: true, equipeId: true, codigo: true },
      }),
      this.prisma.equipe.findMany({
        where: { tenantId, status: UserStatus.ativo },
        select: { id: true, name: true, gerenteId: true },
      }),
      this.prisma.construtora.findMany({
        where: { tenantId },
        select: { id: true, nome: true },
      }),
      this.prisma.empreendimento.findMany({
        where: { tenantId },
        select: { id: true, nome: true, construtoraId: true },
      }),
      this.prisma.funil.findFirst({
        where: { tenantId, tipo: FunilTipo.comercial, ativo: true },
        include: {
          etapas: { where: { active: true }, orderBy: { sortOrder: 'asc' } },
        },
      }),
    ]);
    const etapaVenda =
      funil?.etapas.find((etapa) => etapa.papel === FunilEtapaPapel.aprovado) ??
      funil?.etapas.find((etapa) => etapa.papel === FunilEtapaPapel.venda) ??
      funil?.etapas[funil.etapas.length - 1];

    const erros: { linha: number; mensagem: string }[] = [];
    let criadas = 0;

    for (const [index, linha] of dto.linhas.entries()) {
      const n = index + 2;
      const nomeLead = linha.lead?.trim() ?? '';
      if (!nomeLead) {
        erros.push({ linha: n, mensagem: 'Lead obrigatório.' });
        continue;
      }
      const identificador = linha.identificador?.trim().toUpperCase() ?? '';
      if (parseUserCodigo(identificador) === null) {
        erros.push({
          linha: n,
          mensagem: 'Identificador obrigatório no formato USR01.',
        });
        continue;
      }
      const corretores = users.filter((user) => (user.codigo ?? '').toUpperCase() === identificador);
      if (corretores.length !== 1) {
        erros.push({
          linha: n,
          mensagem:
            corretores.length > 1
              ? `Mais de um usuário com o identificador ${identificador}.`
              : `Usuário não encontrado: ${identificador}. A importação não cria usuário.`,
        });
        continue;
      }
      const nomeEquipe = linha.equipe?.trim() ?? '';
      const equipe = nomeEquipe
        ? equipes.find((item) => norm(item.name) === norm(nomeEquipe))
        : undefined;
      if (nomeEquipe && !equipe) {
        erros.push({
          linha: n,
          mensagem: `Equipe não encontrada: ${nomeEquipe}. A importação não cria equipe.`,
        });
        continue;
      }
      const data = new Date(`${linha.dataVenda.slice(0, 10)}T12:00:00.000Z`);
      if (Number.isNaN(data.getTime())) {
        erros.push({ linha: n, mensagem: 'Data de venda inválida.' });
        continue;
      }
      if (!funil || !etapaVenda) {
        erros.push({ linha: n, mensagem: 'Funil comercial sem etapa de aprovado ou venda.' });
        continue;
      }

      let construtora = construtoras.find(
        (item) => norm(item.nome) === norm(linha.construtora),
      );
      if (!construtora) {
        construtora = await this.prisma.construtora.create({
          data: {
            tenantId,
            nome: linha.construtora.trim(),
            codigo: await nextConstrutoraCodigo(this.prisma, tenantId),
          },
          select: { id: true, nome: true },
        });
        construtoras.push(construtora);
      }
      let empreendimento = empreendimentos.find(
        (item) =>
          norm(item.nome) === norm(linha.empreendimento) &&
          item.construtoraId === construtora.id,
      );
      if (!empreendimento) {
        empreendimento = await this.prisma.empreendimento.create({
          data: {
            tenantId,
            nome: linha.empreendimento.trim(),
            construtoraId: construtora.id,
            finalidade: 'lancamento',
            externalKey: `importacao-${norm(linha.empreendimento).replace(/[^a-z0-9]+/g, '-').slice(0, 40)}-${Date.now()}-${index}`,
          },
          select: { id: true, nome: true, construtoraId: true },
        });
        empreendimentos.push(empreendimento);
      }

      const corretor = corretores[0];
      const gerenteId =
        equipe?.gerenteId ??
        equipes.find((item) => item.id === corretor.equipeId)?.gerenteId ??
        null;

      let leadId: string | null = null;
      if (funil && etapaVenda) {
        const existentes = await this.prisma.lead.findMany({
          where: { tenantId, nome: { equals: nomeLead, mode: 'insensitive' } },
          select: { id: true, corretorId: true },
        });
        const doCorretor = existentes.find((item) => item.corretorId === corretor.id) ?? existentes[0];
        if (doCorretor) {
          leadId = doCorretor.id;
          await this.prisma.lead.update({
            where: { id: doCorretor.id },
            data: {
              tipo: ContatoTipo.cliente,
              corretorId: corretor.id,
              stage: etapaVenda.slug,
              funilId: funil.id,
            },
          });
        } else {
          const criado = await this.prisma.lead.create({
            data: {
              tenantId,
              tipo: ContatoTipo.cliente,
              nome: nomeLead,
              telefone: '(81) 90000-0000',
              email: `lead.${norm(nomeLead).replace(/[^a-z0-9]+/g, '.')}.${Date.now()}.${index}@importacao.local`,
              origem: 'Importação de vendas',
              interesse: 'Comprar',
              cidade: 'Não informado',
              bairro: 'Não informado',
              stage: etapaVenda.slug,
              funilId: funil.id,
              prioridade: 'Média',
              tags: ['Importação de vendas'],
              corretorId: corretor.id,
            },
            select: { id: true },
          });
          leadId = criado.id;
        }
      }

      await this.garantirVendaSemProposta();
      await this.prisma.documentacao.create({
        data: {
          tenantId,
          autorId: requester.id,
          leadId,
          tipoContato: ContatoTipo.cliente,
          stageSituacao: etapaVenda?.slug ?? '',
          nome: nomeLead,
          construtoraId: construtora.id,
          empreendimentoId: empreendimento.id,
          fonte: 'Outro',
          origem: 'lancamento',
          status1: 'Aprovado',
          status2: 'Vendido',
          corretorId: corretor.id,
          gerenteId,
          dataVenda: data,
          vgv: linha.vgv,
          vendaSemProposta: true,
          obs: 'Importada pela planilha de vendas.',
        },
      });
      criadas += 1;
    }

    return { criadas, erros };
  }

  async update(
    id: string,
    dto: UpdateDocumentacaoDto,
    requester: AuthenticatedUser,
  ) {
    const tenantId = requireTenantId(requester);
    const existing = await this.prisma.documentacao.findFirst({
      where: { id, tenantId },
      select: {
        id: true,
        leadId: true,
        dataAnalise: true,
        dataVenda: true,
        corretorId: true,
        gerenteId: true,
        status1: true,
        status2: true,
        vgv: true,
        propostaId: true,
        vendaSemProposta: true,
        autorId: true,
      },
    });
    if (!existing) {
      throw new NotFoundException('Documentação não encontrada.');
    }

    await this.assertCanView(id, tenantId, requester);
    const guided = await this.fichaGuiadaAtiva(requester);
    const porPermissao =
      hasModuleVerb(
        requester.role,
        requester.permissions,
        'documentacao',
        'edit',
      ) ||
      hasModuleVerb(requester.role, requester.permissions, 'vendas', 'edit');
    const editarExplicito =
      requester.permissions?.actions?.['documentacao.edit'] === true ||
      requester.permissions?.actions?.['vendas.edit'] === true;
    const allowed = guided
      ? requester.role === Role.super_admin ||
        existing.autorId === requester.id ||
        editarExplicito
      : requester.role === Role.super_admin || porPermissao;
    if (!allowed) {
      throw new ForbiddenException(
        guided
          ? 'Você só pode editar a documentação que você mesmo abriu.'
          : 'Você não tem permissão para editar esta documentação.',
      );
    }

    const data: Prisma.DocumentacaoUpdateInput = {};
    if (dto.leadId !== undefined) {
      const linked = await this.resolveLinkedLead(tenantId, dto.leadId, {
        optional: true,
      });
      data.lead = linked ? { connect: { id: linked.id } } : { disconnect: true };
      if (linked) {
        data.tipoContato = linked.tipo;
        data.stageSituacao = linked.stage ?? '';
      }
    }
    if (dto.nome !== undefined) data.nome = dto.nome.trim();
    if (dto.construtoraId !== undefined) {
      data.construtora = dto.construtoraId
        ? { connect: { id: dto.construtoraId } }
        : { disconnect: true };
    }
    if (dto.empreendimentoId !== undefined) {
      data.empreendimento = dto.empreendimentoId
        ? { connect: { id: dto.empreendimentoId } }
        : { disconnect: true };
    }
    if (dto.origem !== undefined) {
      data.origem = dto.origem === 'usado' ? 'usado' : 'lancamento';
    }
    if (dto.proprietarioId !== undefined) {
      data.proprietarioId = dto.proprietarioId || null;
    }
    if (dto.interessadoId !== undefined) {
      data.interessadoId = dto.interessadoId || null;
    }
    if (dto.matricula !== undefined) {
      data.matricula = dto.matricula?.trim() || '';
    }
    if (dto.fonte !== undefined) {
      data.fonte = await this.resolveCatalogLabel(
        tenantId,
        CatalogType.documentacao_fonte,
        dto.fonte,
        'Fonte',
        { keepUnknown: true },
      );
    }
    if (dto.status1 !== undefined) {
      data.status1 = await this.resolveCatalogLabel(
        tenantId,
        CatalogType.documentacao_status1,
        dto.status1,
        'Status 1',
        { keepUnknown: true },
      );
    }
    if (dto.status2 !== undefined) {
      data.status2 = await this.resolveCatalogLabel(
        tenantId,
        CatalogType.documentacao_status2,
        dto.status2,
        'Status 2',
        { keepUnknown: true },
      );
    }
    if (dto.corretorId !== undefined) {
      const resolvedCorretorId = await this.resolveCreditCorretorId(
        dto.corretorId,
        tenantId,
      );
      data.corretor = resolvedCorretorId
        ? { connect: { id: resolvedCorretorId } }
        : { disconnect: true };
    }
    if (dto.gerenteId !== undefined) {
      if (dto.gerenteId) {
        data.gerente = { connect: { id: dto.gerenteId } };
      } else {
        const corretorForResolve =
          dto.corretorId !== undefined
            ? dto.corretorId
            : existing.corretorId;
        const resolved = corretorForResolve
          ? await this.resolveGerenteOfCorretor(corretorForResolve, tenantId)
          : null;
        data.gerente = resolved
          ? { connect: { id: resolved } }
          : { disconnect: true };
      }
    } else if (dto.corretorId) {
      const resolved = await this.resolveGerenteOfCorretor(
        dto.corretorId,
        tenantId,
      );
      if (resolved) {
        data.gerente = { connect: { id: resolved } };
      }
    }
    if (dto.dataAnalise !== undefined) {
      data.dataAnalise = parseOptionalDate(dto.dataAnalise) ?? null;
    } else if (
      dto.status1 !== undefined &&
      isStatusAnalise(dto.status1) &&
      (!existing.dataAnalise || !isStatusAnalise(existing.status1))
    ) {
      data.dataAnalise = todayDateOnly();
    }
    if (dto.dataVenda !== undefined) {
      data.dataVenda = parseOptionalDate(dto.dataVenda) ?? null;
    }
    if (dto.vgv !== undefined) data.vgv = dto.vgv;
    if (dto.propostaId !== undefined) {
      const propostaId = await this.resolvePropostaId(tenantId, dto.propostaId);
      data.proposta = propostaId
        ? { connect: { id: propostaId } }
        : { disconnect: true };
    }
    if (dto.vendaSemProposta !== undefined) {
      data.vendaSemProposta = dto.vendaSemProposta;
    }

    const status2Atual =
      typeof data.status2 === 'string' ? data.status2 : existing.status2;
    const vgvAtual = dto.vgv !== undefined ? dto.vgv : existing.vgv;
    const status2Final = status2QuandoTemVgv(status2Atual, vgvAtual);
    if (status2Final !== existing.status2 || dto.status2 !== undefined) {
      data.status2 = status2Final;
    }
    if (
      dto.dataVenda === undefined &&
      isStatusVendido(status2Final) &&
      !existing.dataVenda
    ) {
      data.dataVenda = todayCivilDate();
    }
    if (dto.obs !== undefined) data.obs = dto.obs?.trim() || null;
    if (dto.temEntrada !== undefined) {
      data.temEntrada = dto.temEntrada;
      if (!dto.temEntrada) data.valorEntrada = null;
    }
    if (dto.valorEntrada !== undefined && dto.temEntrada !== false) {
      data.valorEntrada = dto.valorEntrada;
    }
    if (dto.temFgts !== undefined) {
      data.temFgts = dto.temFgts;
      if (!dto.temFgts) data.valorFgts = null;
    }
    if (dto.valorFgts !== undefined && dto.temFgts !== false) {
      data.valorFgts = dto.valorFgts;
    }
    if (dto.temDependente !== undefined) data.temDependente = dto.temDependente;
    if (dto.jornada !== undefined) {
      data.jornada =
        dto.jornada == null ? Prisma.JsonNull : jornadaSanitizada(dto.jornada);
    }
    if (dto.createdAt !== undefined) {
      const createdAt = parseOptionalCreatedAt(dto.createdAt);
      if (createdAt) data.createdAt = createdAt;
    }

    const vgvFinal = dto.vgv !== undefined ? dto.vgv : existing.vgv;
    const dataVendaFinal =
      dto.dataVenda !== undefined
        ? parseOptionalDate(dto.dataVenda)
        : existing.dataVenda;
    const propostaFinal =
      dto.propostaId !== undefined
        ? await this.resolvePropostaId(tenantId, dto.propostaId)
        : existing.propostaId;
    const vendaSemPropostaFinal =
      dto.vendaSemProposta !== undefined
        ? dto.vendaSemProposta
        : existing.vendaSemProposta;
    this.exigirPropostaNaVenda(
      vgvFinal,
      dataVendaFinal,
      propostaFinal,
      vendaSemPropostaFinal,
    );

    await this.garantirVendaSemProposta();
    const updated = await this.prisma.documentacao.update({
      where: { id },
      data,
      select: docSelect,
    });
    const tagLeadIds = new Set(
      [existing.leadId, updated.leadId].filter((value): value is string => Boolean(value)),
    );
    for (const leadId of tagLeadIds) {
      await this.syncLeadDocumentacaoTags(leadId, tenantId);
    }
    if (dto.participantes) {
      return this.salvarParticipantes(updated.id, tenantId, dto.participantes);
    }
    return updated;
  }

  async marcarJornada(
    id: string,
    jornada: Record<string, string | null>,
    requester: AuthenticatedUser,
  ) {
    const tenantId = requireTenantId(requester);
    const existing = await this.prisma.documentacao.findFirst({
      where: { id, tenantId },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('Documentação não encontrada.');
    }
    await this.assertCanView(id, tenantId, requester);
    return this.prisma.documentacao.update({
      where: { id },
      data: { jornada: jornadaSanitizada(jornada) },
      select: docSelect,
    });
  }

  async remove(id: string, requester: AuthenticatedUser) {
    const tenantId = requireTenantId(requester);
    const existing = await this.prisma.documentacao.findFirst({
      where: { id, tenantId },
      select: {
        id: true,
        leadId: true,
      },
    });
    if (!existing) {
      throw new NotFoundException('Documentação não encontrada.');
    }

    await this.assertCanView(id, tenantId, requester);
    if (!this.canDeleteDocumentacao(requester)) {
      throw new ForbiddenException(
        'Você não tem permissão para excluir esta documentação.',
      );
    }

    await this.prisma.documentacao.delete({ where: { id } });
    if (existing.leadId) {
      await this.syncLeadDocumentacaoTags(existing.leadId, tenantId);
    }
    return { ok: true };
  }

  /**
   * - Corretor: fichas em que está creditado (corretorId / lead).
   *   Quem importa a planilha lança para a imobiliária inteira.
   * - Gerente: fichas em que é o gerente ou da própria equipe
   * - Analista / Admin: visão global do tenant
   */
  private async buildVisibilityWhere(
    requester: AuthenticatedUser,
  ): Promise<Prisma.DocumentacaoWhereInput> {
    switch (requester.role) {
      case Role.admin:
      case Role.analista:
      case Role.super_admin:
        return {};
      case Role.corretor:
      case Role.treinee:
        if (
          canImportVendasPlanilha(requester.role, requester.permissions) ||
          requester.permissions?.modules?.documentacao === true ||
          requester.permissions?.modules?.vendas === true ||
          requester.permissions?.modules?.financeiro === true
        ) {
          return {};
        }
        return documentacaoVinculadaAoCorretorWhere(requester.id);
      case Role.gerente: {
        const teamCorretorIds =
          (await this.teamScope.getVisibleCorretorIds(requester)) ?? [];
        const teamActorIds = [...new Set([...teamCorretorIds, requester.id])];
        return {
          OR: [
            { gerenteId: requester.id },
            documentacaoVinculadaAoCorretorWhere(teamActorIds),
            { participantes: { some: { userId: requester.id } } },
          ],
        };
      }
      default:
        if (
          hasUserModule(requester.role, requester.permissions, 'documentacao') ||
          hasUserModule(requester.role, requester.permissions, 'vendas')
        ) {
          return {};
        }
        throw new ForbiddenException(
          'Você não tem permissão para acessar este recurso.',
        );
    }
  }

  private async assertCanView(
    id: string,
    tenantId: string,
    requester: AuthenticatedUser,
  ) {
    const visibility = await this.buildVisibilityWhere(requester);
    const found = await this.prisma.documentacao.findFirst({
      where: {
        id,
        tenantId,
        ...(Object.keys(visibility).length > 0 ? { AND: [visibility] } : {}),
      },
      select: { id: true },
    });
    if (!found) {
      throw new NotFoundException('Documentação não encontrada.');
    }
  }


  private async fichaGuiadaAtiva(requester: AuthenticatedUser): Promise<boolean> {
    const tenantId = requireTenantId(requester);
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { plano: true, modules: true },
    });
    if (!tenant) return false;
    const modules = applyPlanoModules(tenant.plano, tenant.modules);
    return modules[FICHA_ANALISE_GUIADA_KEY] === true;
  }

  /** Cria a ficha ao entrar na análise. Usado dispensa construtora e empreendimento. */
  async abrirFichaGuiada(
    dto: {
      leadId: string;
      construtoraId?: string | null;
      empreendimentoId?: string | null;
      imovelId?: string | null;
      nome: string;
      fonte: string;
      origem?: 'lancamento' | 'usado';
    },
    requester: AuthenticatedUser,
  ) {
    if (!(await this.fichaGuiadaAtiva(requester))) {
      throw new ForbiddenException(
        'A ficha guiada na análise não está ativa nesta imobiliária.',
      );
    }
    const tenantId = requireTenantId(requester);
    const imovelId = dto.imovelId || null;
    const empreendimentoDoImovel = imovelId
      ? await this.espelharImovelNoCatalogo(tenantId, imovelId)
      : null;
    const usado = dto.origem === 'usado' || Boolean(imovelId);
    if (!dto.fonte?.trim()) {
      throw new BadRequestException('Informe a fonte.');
    }
    if (
      !usado &&
      (!dto.construtoraId || !(dto.empreendimentoId || empreendimentoDoImovel))
    ) {
      throw new BadRequestException(
        'Informe a construtora, o empreendimento e a fonte.',
      );
    }
    const origem = usado ? 'usado' : 'lancamento';
    const construtoraId = usado ? dto.construtoraId || null : dto.construtoraId!;
    const empreendimentoId = usado
      ? empreendimentoDoImovel || dto.empreendimentoId || null
      : dto.empreendimentoId!;
    const existing = await this.prisma.documentacao.findFirst({
      where: { tenantId, leadId: dto.leadId },
      select: { id: true, autorId: true },
    });
    if (existing) {
      if (existing.autorId !== requester.id) {
        throw new ForbiddenException(
          'Já existe uma ficha deste lead aberta por outra pessoa.',
        );
      }
      return this.update(
        existing.id,
        {
          construtoraId,
          empreendimentoId,
          fonte: dto.fonte.trim(),
          origem,
        },
        requester,
      );
    }
    return this.create(
      {
        leadId: dto.leadId,
        nome: dto.nome,
        construtoraId,
        empreendimentoId,
        fonte: dto.fonte.trim(),
        origem,
        status1: 'Em análise',
        status2: 'Andamento',
        corretorId:
          requester.role === Role.analista ? null : requester.id,
        dataAnalise: new Date().toISOString().slice(0, 10),
      },
      requester,
    );
  }

  /** Garante o empreendimento espelho do imóvel usado para gravar na ficha. */
  private async espelharImovelNoCatalogo(tenantId: string, imovelId: string) {
    const imovel = await this.prisma.imovel.findFirst({
      where: { id: imovelId, tenantId },
      select: {
        id: true,
        empreendimentoId: true,
        tipo: true,
        logradouro: true,
        numero: true,
        bairro: true,
        cidade: true,
      },
    });
    if (!imovel) {
      throw new BadRequestException('Imóvel não encontrado.');
    }
    if (imovel.empreendimentoId) {
      const atual = await this.prisma.empreendimento.findFirst({
        where: { id: imovel.empreendimentoId, tenantId },
        select: { id: true },
      });
      if (atual) return atual.id;
    }
    const externalKey = `captacao-imovel-${imovel.id}`;
    const existente = await this.prisma.empreendimento.findFirst({
      where: { tenantId, externalKey },
      select: { id: true },
    });
    const empreendimentoId =
      existente?.id ??
      (
        await this.prisma.empreendimento.create({
          data: {
            tenantId,
            externalKey,
            tags: ['Captação'],
            ativo: true,
            visivelNoSite: false,
            nome: (imovelTitulo(imovel) || 'Imóvel').slice(0, 180),
            cidade: imovel.cidade.trim() || null,
          },
          select: { id: true },
        })
      ).id;
    await this.prisma.imovel.update({
      where: { id: imovel.id },
      data: { empreendimentoId },
    });
    return empreendimentoId;
  }

  private async vendaDiretaAtiva(requester: AuthenticatedUser): Promise<boolean> {
    const tenantId = requireTenantId(requester);
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { plano: true, modules: true },
    });
    if (!tenant) return false;
    const modules = applyPlanoModules(tenant.plano, tenant.modules);
    return modules[VENDA_DIRETA_FUNIL_KEY] === true;
  }

  /**
   * Lança a venda a partir do funil, sem ficha prévia e sem proposta.
   * O registro entra no módulo de vendas com status vendido.
   */
  async registrarVendaFunil(
    dto: RegistrarVendaFunilDto,
    requester: AuthenticatedUser,
  ) {
    if (!(await this.vendaDiretaAtiva(requester))) {
      throw new ForbiddenException(
        'A venda direta pelo funil não está ativa nesta imobiliária.',
      );
    }
    const tenantId = requireTenantId(requester);
    const dataVenda = parseOptionalDate(dto.dataVenda);
    if (!dataVenda) {
      throw new BadRequestException('Informe a data da venda.');
    }
    const empreendimento = await this.prisma.empreendimento.findFirst({
      where: { id: dto.empreendimentoId, tenantId },
      select: { id: true, construtoraId: true },
    });
    if (!empreendimento) {
      throw new BadRequestException('Empreendimento não encontrado.');
    }
    if (
      !empreendimento.construtoraId ||
      empreendimento.construtoraId !== dto.construtoraId
    ) {
      throw new BadRequestException(
        'A construtora não corresponde ao empreendimento escolhido.',
      );
    }
    const lead = await this.prisma.lead.findFirst({
      where: { id: dto.leadId, tenantId },
      select: {
        id: true,
        nome: true,
        tipo: true,
        stage: true,
        corretorId: true,
        equipe: { select: { gerenteId: true } },
      },
    });
    if (!lead) throw new NotFoundException('Lead não encontrado.');

    const fontes = await this.prisma.catalogItem.findMany({
      where: { tenantId, type: CatalogType.documentacao_fonte, active: true },
      select: { label: true },
      orderBy: { label: 'asc' },
    });
    const status1Items = await this.prisma.catalogItem.findMany({
      where: { tenantId, type: CatalogType.documentacao_status1, active: true },
      select: { label: true },
    });
    const status2Items = await this.prisma.catalogItem.findMany({
      where: { tenantId, type: CatalogType.documentacao_status2, active: true },
      select: { label: true },
    });
    const fonte =
      fontes.find((item) => item.label.trim().toLowerCase() === 'outro')
        ?.label ??
      fontes[0]?.label ??
      'Outro';
    const status1 =
      status1Items.find((item) =>
        item.label.trim().toLowerCase().includes('aprov'),
      )?.label ?? 'Aprovado';
    const status2 =
      status2Items.find((item) => isStatusVendido(item.label))?.label ??
      'Vendido';

    const corretorId = lead.corretorId;
    const gerenteId =
      lead.equipe?.gerenteId ??
      (requester.role === Role.gerente ? requester.id : null);

    const venda = {
      construtoraId: dto.construtoraId,
      empreendimentoId: dto.empreendimentoId,
      status1,
      status2,
      dataVenda,
      vgv: dto.vgv,
      vendaSemProposta: true,
      corretorId,
      gerenteId,
    };

    const existing = await this.prisma.documentacao.findFirst({
      where: { tenantId, leadId: lead.id },
      select: { id: true },
      orderBy: { createdAt: 'desc' },
    });

    const saved = existing
      ? await this.prisma.documentacao.update({
          where: { id: existing.id },
          data: venda,
          select: docSelect,
        })
      : await this.prisma.documentacao.create({
          data: {
            tenantId,
            autorId: requester.id,
            leadId: lead.id,
            tipoContato: lead.tipo,
            stageSituacao: lead.stage,
            nome: lead.nome,
            fonte,
            origem: 'lancamento',
            ...venda,
          },
          select: docSelect,
        });

    await this.prisma.lead.update({
      where: { id: lead.id },
      data: {
        construtoraId: dto.construtoraId,
        empreendimentoId: dto.empreendimentoId,
      },
    });
    await this.syncLeadDocumentacaoTags(lead.id, tenantId);
    if (dto.participantes?.length) {
      return this.salvarParticipantes(saved.id, tenantId, dto.participantes);
    }
    return saved;
  }

  async salvarParticipantes(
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
      where: { tenantId, id: { in: ids }, status: UserStatus.ativo },
      select: { id: true },
    });
    if (users.length !== ids.length) {
      throw new BadRequestException('Participante inválido ou inativo.');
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
            (item.papel === 'corretor' && item.userId === principais.corretorId) ||
            (item.papel === 'gerente' && item.userId === principais.gerenteId),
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
    await this.financeiro?.sincronizarComissoesDaDocumentacao(
      documentacaoId,
      tenantId,
    );
    return this.prisma.documentacao.findFirstOrThrow({
      where: { id: documentacaoId, tenantId },
      select: docSelect,
    });
  }

  private canDeleteDocumentacao(requester: AuthenticatedUser): boolean {
    return (
      requester.role === Role.super_admin ||
      hasModuleVerb(requester.role, requester.permissions, 'documentacao', 'delete')
    );
  }


  private async resolveCreditCorretorId(
    corretorId: string | null | undefined,
    tenantId: string,
  ): Promise<string | null> {
    if (corretorId == null || corretorId === '') return null;

    const user = await this.prisma.user.findFirst({
      where: {
        id: corretorId,
        tenantId,
        status: UserStatus.ativo,
        role: {
          in: [Role.corretor, Role.treinee, Role.admin, Role.gerente],
        },
      },
      select: { id: true },
    });

    if (!user) {
      throw new BadRequestException(
        'Corretor inválido ou inativo neste tenant.',
      );
    }

    return user.id;
  }

  private async resolveGerenteOfCorretor(
    corretorId: string,
    tenantId: string,
  ): Promise<string | null> {
    const corretor = await this.prisma.user.findFirst({
      where: { id: corretorId, tenantId },
      select: {
        equipe: { select: { gerenteId: true } },
      },
    });
    return corretor?.equipe?.gerenteId ?? null;
  }


  private async resolveLinkedLead(
    tenantId: string,
    leadId: string | null | undefined,
    options?: { optional?: boolean },
  ) {
    if (leadId == null || leadId === '') return null;
    const lead = await this.prisma.lead.findFirst({
      where: { id: leadId, tenantId, perdidoAt: null },
      select: { id: true, tipo: true, stage: true },
    });
    if (!lead) {
      if (options?.optional) return null;
      throw new BadRequestException(
        'Lead ou cliente inválido. Selecione um cadastro existente.',
      );
    }
    return lead;
  }

  /** Espelha o status da ficha mais recente como tag no card do lead/cliente. */
  private async syncLeadDocumentacaoTags(leadId: string, tenantId: string) {
    const [lead, latest, catalog] = await Promise.all([
      this.prisma.lead.findFirst({
        where: { id: leadId, tenantId },
        select: { id: true, tags: true },
      }),
      this.prisma.documentacao.findFirst({
        where: { leadId, tenantId },
        orderBy: { updatedAt: 'desc' },
        select: { status1: true, status2: true },
      }),
      this.prisma.catalogItem.findMany({
        where: {
          tenantId,
          type: {
            in: [
              CatalogType.documentacao_status1,
              CatalogType.documentacao_status2,
            ],
          },
        },
        select: { label: true },
      }),
    ]);
    if (!lead) return;

    const catalogKeys = new Set(
      catalog.map((item) => item.label.trim().toLowerCase()).filter(Boolean),
    );
    const kept = lead.tags.filter(
      (tag) => !catalogKeys.has(tag.trim().toLowerCase()),
    );
    const next = [...kept];
    for (const label of [latest?.status1, latest?.status2]) {
      const value = label?.trim();
      if (!value) continue;
      if (next.some((tag) => tag.trim().toLowerCase() === value.toLowerCase())) {
        continue;
      }
      next.push(value);
    }
    const same =
      next.length === lead.tags.length &&
      next.every((tag, index) => tag === lead.tags[index]);
    if (same) return;
    await this.prisma.lead.update({
      where: { id: lead.id },
      data: { tags: next },
    });
  }

  private async resolveCatalogLabel(
    tenantId: string,
    type:
      | typeof CatalogType.documentacao_fonte
      | typeof CatalogType.documentacao_status1
      | typeof CatalogType.documentacao_status2,
    raw: string,
    field: string,
    options?: { keepUnknown?: boolean },
  ): Promise<string> {
    const label = raw.trim();
    if (!label) {
      throw new BadRequestException(`Informe ${field}.`);
    }
    const items = await this.prisma.catalogItem.findMany({
      where: { tenantId, type, active: true },
      select: { label: true },
    });
    const found = items.find(
      (item) => item.label.trim().toLowerCase() === label.toLowerCase(),
    );
    if (!found) {
      if (options?.keepUnknown) return label;
      throw new BadRequestException(
        `${field} “${label}” não está no catálogo. Cadastre em Configurações → Documentação.`,
      );
    }
    return found.label;
  }

}
