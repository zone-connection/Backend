import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  MetaEscopo,
  MetaOrigem,
  MetaPeriodo,
  MetaTipo,
  Prisma,
  Role,
  TenantPlano,
  UserStatus,
} from '@prisma/client';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import {
  documentacaoOperacionalWhere,
  documentacaoVendaNoPeriodoWhere,
  documentacaoVinculadaAoCorretorWhere,
  status2Group,
} from '../common/utils/documentacao-status';
import { vgvCreditadoParaUsuarios } from '../documentacao/venda-participacao.util';
import { requireTenantId, isPlatformAdmin } from '../common/utils/tenant';
import { isCorretorLike } from '../common/utils/roles';
import { requesterHasModuleVerb } from '../common/utils/user-permissions';
import { TeamScopeService } from '../equipes/team-scope.service';
import { PrismaService } from '../prisma/prisma.service';
import { contarVisitasEReunioes } from './visitas-reunioes';
import { CreateMetaDto } from './dto/create-meta.dto';
import { UpdateMetaDto } from './dto/update-meta.dto';

const BRASIL_UTC_OFFSET_MS = 3 * 60 * 60 * 1000;

const metaInclude = {
  corretor: {
    select: {
      id: true,
      name: true,
      equipeId: true,
      equipe: { select: { id: true, name: true } },
    },
  },
  gerente: {
    select: {
      id: true,
      name: true,
      equipeGerenciada: { select: { id: true, name: true } },
    },
  },
  criador: { select: { id: true, name: true } },
  recorrencia: { select: { id: true, ativa: true } },
} as const;

type DestinoMeta = {
  escopo: MetaEscopo;
  origem: MetaOrigem;
  corretorId: string | null;
  gerenteId: string | null;
};

@Injectable()
export class MetasService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly teamScope: TeamScopeService,
  ) {}

  async list(requester: AuthenticatedUser) {
    const tenantId = requireTenantId(requester);
    await this.materializar(tenantId);
    const agora = new Date();
    const where = await this.buildListWhere(requester, agora);
    const metas = await this.prisma.meta.findMany({
      where,
      include: metaInclude,
      orderBy: [
        { escopo: 'asc' },
        { periodo: 'asc' },
        { tipo: 'asc' },
        { createdAt: 'desc' },
      ],
    });

    const comProgresso = await Promise.all(
      metas.map((meta) => this.withProgress(meta, tenantId)),
    );
    const chave = (meta: {
      escopo: string;
      origem: string;
      tipo: string;
      periodo: string;
      corretorId: string | null;
      gerenteId: string | null;
    }) =>
      [
        meta.escopo,
        meta.origem,
        meta.tipo,
        meta.periodo,
        meta.corretorId ?? '',
        meta.gerenteId ?? '',
      ].join('|');
    const ehAtual = (inicio: Date, fim: Date) =>
      inicio.getTime() <= agora.getTime() && fim.getTime() > agora.getTime();
    const anteriores = new Map(
      comProgresso
        .filter((meta) => !ehAtual(meta.inicio, meta.fim))
        .map((meta) => [chave(meta), meta]),
    );

    return comProgresso.map((meta) => {
      const atual = ehAtual(meta.inicio, meta.fim);
      const anterior = atual ? anteriores.get(chave(meta)) : undefined;
      return {
        ...meta,
        ciclo: atual ? ('atual' as const) : ('anterior' as const),
        anterior: anterior
          ? {
              valor: anterior.valor,
              atual: anterior.atual,
              percentual: anterior.percentual,
              inicio: anterior.inicio,
              fim: anterior.fim,
            }
          : null,
      };
    });
  }

  async create(dto: CreateMetaDto, requester: AuthenticatedUser) {
    const tenantId = requireTenantId(requester);
    const valor = normalizarValorMeta(dto.tipo, dto.valor);
    const definicao = this.getDefinicaoPeriodo(dto.periodo);
    const destino = await this.getDestinoCriacao(dto, requester);

    const existente = await this.findExisting(tenantId, destino, dto, definicao.inicio);
    let recorrenciaId = existente?.recorrenciaId ?? null;
    if (dto.recorrente) {
      recorrenciaId = await this.salvarRecorrencia({
        id: recorrenciaId,
        tenantId,
        destino,
        criadorId: requester.id,
        tipo: dto.tipo as MetaTipo,
        periodo: dto.periodo as MetaPeriodo,
        valor,
        ativa: true,
      });
    }
    const meta = existente
      ? await this.prisma.meta.update({
          where: { id: existente.id },
          data: {
            valor,
            ...(dto.titulo !== undefined
              ? { titulo: normalizeTitulo(dto.titulo) }
              : {}),
            criadorId: requester.id,
            fim: definicao.fim,
            ...(recorrenciaId ? { recorrenciaId } : {}),
          },
          include: metaInclude,
        })
      : await this.prisma.meta.create({
          data: {
            tenantId,
            escopo: destino.escopo,
            corretorId: destino.corretorId,
            gerenteId: destino.gerenteId,
            criadorId: requester.id,
            origem: destino.origem,
            tipo: dto.tipo as MetaTipo,
            periodo: dto.periodo as MetaPeriodo,
            titulo: normalizeTitulo(dto.titulo),
            valor,
            recorrenciaId,
            ...definicao,
          },
          include: metaInclude,
        });

    return this.withProgress(meta, tenantId);
  }

  async update(id: string, dto: UpdateMetaDto, requester: AuthenticatedUser) {
    const meta = await this.findEditable(id, requester);
    const periodo = (dto.periodo as MetaPeriodo | undefined) ?? meta.periodo;
    const tipo = (dto.tipo as MetaTipo | undefined) ?? meta.tipo;
    const valor = normalizarValorMeta(tipo, dto.valor);
    const definicao =
      dto.periodo && dto.periodo !== meta.periodo
        ? this.getDefinicaoPeriodo(dto.periodo)
        : null;
    const tenantId = requireTenantId(requester);
    let recorrenciaId = meta.recorrenciaId;

    if (dto.recorrente === true) {
      recorrenciaId = await this.salvarRecorrencia({
        id: recorrenciaId,
        tenantId,
        destino: {
          escopo: meta.escopo,
          origem: meta.origem,
          corretorId: meta.corretorId,
          gerenteId: meta.gerenteId,
        },
        criadorId: meta.criadorId,
        tipo,
        periodo,
        valor,
        ativa: true,
      });
      if (dto.aplicar === 'gerados') {
        await this.prisma.meta.updateMany({
          where: { recorrenciaId, tenantId },
          data: { valor },
        });
      }
    } else if (dto.recorrente === false && recorrenciaId) {
      await this.prisma.metaRecorrencia.update({
        where: { id: recorrenciaId },
        data: { ativa: false },
      });
    }

    const atualizarInstancia =
      dto.recorrente !== true || dto.aplicar === 'gerados';
    try {
      const updated = await this.prisma.meta.update({
        where: { id: meta.id },
        data: {
          ...(atualizarInstancia ? { valor } : {}),
          tipo,
          periodo,
          ...(definicao ?? {}),
          ...(dto.titulo !== undefined
            ? { titulo: normalizeTitulo(dto.titulo) }
            : {}),
          ...(recorrenciaId ? { recorrenciaId } : {}),
        },
        include: metaInclude,
      });
      return this.withProgress(updated, tenantId);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new BadRequestException(
          'Já existe uma meta com esse título, tipo e período para este responsável.',
        );
      }
      throw error;
    }
  }

  async remove(id: string, requester: AuthenticatedUser) {
    const meta = await this.findEditable(id, requester);
    await this.prisma.meta.delete({ where: { id: meta.id } });
    return { ok: true };
  }

  private async buildListWhere(
    requester: AuthenticatedUser,
    agora: Date,
  ): Promise<Prisma.MetaWhereInput> {
    const tenantId = requireTenantId(requester);
    const janelasAnteriores = [
      MetaPeriodo.diaria,
      MetaPeriodo.semanal,
      MetaPeriodo.mensal,
      MetaPeriodo.trimestral,
      MetaPeriodo.semestral,
      MetaPeriodo.anual,
    ].map((periodo) => ({
      periodo,
      ...this.getDefinicaoPeriodo(periodo, -1),
    }));
    const base: Prisma.MetaWhereInput = {
      tenantId,
      OR: [
        { inicio: { lte: agora }, fim: { gt: agora } },
        {
          OR: janelasAnteriores.map((janela) => ({
            periodo: janela.periodo,
            inicio: janela.inicio,
            fim: janela.fim,
          })),
        },
      ],
    };

    if (isPlatformAdmin(requester)) {
      return { ...base, escopo: MetaEscopo.imobiliaria };
    }

    if (String(requester.role) === Role.admin) {
      return base;
    }

    if (isCorretorLike(requester.role)) {
      return {
        ...base,
        OR: [
          { escopo: MetaEscopo.corretor, corretorId: requester.id },
          { escopo: MetaEscopo.imobiliaria },
        ],
      };
    }

    if (requester.role === Role.gerente) {
      const corretorIds =
        (await this.teamScope.getVisibleCorretorIds(requester)) ?? [];
      return {
        ...base,
        OR: [
          {
            escopo: MetaEscopo.corretor,
            corretorId: { in: corretorIds },
          },
          { escopo: MetaEscopo.gerente, gerenteId: requester.id },
          { escopo: MetaEscopo.imobiliaria },
        ],
      };
    }

    throw new ForbiddenException('Sem permissão para visualizar metas.');
  }

  private async findExisting(
    tenantId: string,
    destino: DestinoMeta,
    dto: CreateMetaDto,
    inicio: Date,
  ) {
    return this.prisma.meta.findFirst({
      where: {
        tenantId,
        escopo: destino.escopo,
        origem: destino.origem,
        tipo: dto.tipo as MetaTipo,
        periodo: dto.periodo as MetaPeriodo,
        inicio,
        titulo: normalizeTitulo(dto.titulo),
        corretorId: destino.corretorId,
        gerenteId: destino.gerenteId,
      },
      select: { id: true, recorrenciaId: true },
    });
  }

  /**
   * Cria a meta do período corrente para cada definição ativa.
   * Se o período já existir, não cria outra.
   */
  async materializar(tenantId: string) {
    const recorrencias = await this.prisma.metaRecorrencia.findMany({
      where: { tenantId, ativa: true },
    });
    for (const rec of recorrencias) {
      const janela = this.getDefinicaoPeriodo(rec.periodo);
      const existente = await this.prisma.meta.findFirst({
        where: {
          tenantId,
          escopo: rec.escopo,
          origem: rec.origem,
          tipo: rec.tipo,
          periodo: rec.periodo,
          inicio: janela.inicio,
          corretorId: rec.corretorId,
          gerenteId: rec.gerenteId,
        },
        select: { id: true, recorrenciaId: true },
      });
      if (existente) {
        if (!existente.recorrenciaId) {
          await this.prisma.meta.update({
            where: { id: existente.id },
            data: { recorrenciaId: rec.id },
          });
        }
        continue;
      }
      try {
        await this.prisma.meta.create({
          data: {
            tenantId,
            escopo: rec.escopo,
            corretorId: rec.corretorId,
            gerenteId: rec.gerenteId,
            criadorId: rec.criadorId,
            origem: rec.origem,
            tipo: rec.tipo,
            periodo: rec.periodo,
            valor: rec.valor,
            recorrenciaId: rec.id,
            ...janela,
          },
        });
      } catch (err) {
        if (
          !(err instanceof Prisma.PrismaClientKnownRequestError) ||
          err.code !== 'P2002'
        ) {
          throw err;
        }
      }
    }
  }

  private async salvarRecorrencia(input: {
    id: string | null;
    tenantId: string;
    destino: DestinoMeta;
    criadorId: string;
    tipo: MetaTipo;
    periodo: MetaPeriodo;
    valor: number;
    ativa: boolean;
  }) {
    if (input.id) {
      await this.prisma.metaRecorrencia.update({
        where: { id: input.id },
        data: { valor: input.valor, ativa: input.ativa },
      });
      return input.id;
    }
    const criada = await this.prisma.metaRecorrencia.create({
      data: {
        tenantId: input.tenantId,
        escopo: input.destino.escopo,
        corretorId: input.destino.corretorId,
        gerenteId: input.destino.gerenteId,
        criadorId: input.criadorId,
        origem: input.destino.origem,
        tipo: input.tipo,
        periodo: input.periodo,
        valor: input.valor,
        ativa: input.ativa,
      },
    });
    return criada.id;
  }

  private async getDestinoCriacao(
    dto: CreateMetaDto,
    requester: AuthenticatedUser,
  ): Promise<DestinoMeta> {
    const tenantId = requireTenantId(requester);
    const escopo = (dto.escopo as MetaEscopo | undefined) ?? MetaEscopo.corretor;

    if (!requesterHasModuleVerb(requester, 'metas', 'create')) {
      throw new ForbiddenException('Você não tem permissão para criar metas.');
    }

    if (isPlatformAdmin(requester)) {
      return {
        escopo: MetaEscopo.imobiliaria,
        origem: MetaOrigem.admin,
        corretorId: null,
        gerenteId: null,
      };
    }

    if (isCorretorLike(requester.role)) {
      if (escopo !== MetaEscopo.corretor) {
        throw new ForbiddenException(
          'Corretores só podem criar metas pessoais.',
        );
      }
      return {
        escopo: MetaEscopo.corretor,
        origem: MetaOrigem.pessoal,
        corretorId: requester.id,
        gerenteId: null,
      };
    }

    if (requester.role === Role.gerente) {
      if (escopo !== MetaEscopo.corretor) {
        throw new ForbiddenException(
          'Gerentes só podem definir metas para corretores da equipe.',
        );
      }
      if (!dto.corretorId) {
        throw new ForbiddenException('Selecione um corretor da sua equipe.');
      }
      if (!(await this.teamScope.canAccessCorretor(requester, dto.corretorId))) {
        throw new ForbiddenException(
          'Você só pode atribuir metas aos corretores da sua equipe.',
        );
      }
      const corretor = await this.prisma.user.findFirst({
        where: {
          id: dto.corretorId,
          tenantId,
          role: { in: [Role.corretor, Role.treinee] },
          status: UserStatus.ativo,
        },
        select: { id: true },
      });
      if (!corretor) {
        throw new NotFoundException('Corretor ativo não encontrado.');
      }
      return {
        escopo: MetaEscopo.corretor,
        origem: MetaOrigem.gerente,
        corretorId: dto.corretorId,
        gerenteId: null,
      };
    }

    if (
      String(requester.role) !== Role.admin &&
      !requesterHasModuleVerb(requester, 'metas', 'create')
    ) {
      throw new ForbiddenException(
        'Você não tem permissão para criar metas.',
      );
    }

    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { plano: true },
    });
    // Solo: sem escopo de imobiliária/equipe/corretor — meta única do tenant.
    if (tenant?.plano === TenantPlano.solo) {
      return {
        escopo: MetaEscopo.imobiliaria,
        origem: MetaOrigem.admin,
        corretorId: null,
        gerenteId: null,
      };
    }

    if (escopo === MetaEscopo.imobiliaria) {
      return {
        escopo: MetaEscopo.imobiliaria,
        origem: MetaOrigem.admin,
        corretorId: null,
        gerenteId: null,
      };
    }

    if (escopo === MetaEscopo.gerente) {
      if (!dto.gerenteId) {
        throw new ForbiddenException('Selecione o gerente da meta.');
      }
      const gerente = await this.prisma.user.findFirst({
        where: {
          id: dto.gerenteId,
          tenantId,
          role: Role.gerente,
          status: UserStatus.ativo,
        },
        select: { id: true },
      });
      if (!gerente) {
        throw new NotFoundException('Gerente ativo não encontrado.');
      }
      return {
        escopo: MetaEscopo.gerente,
        origem: MetaOrigem.admin,
        corretorId: null,
        gerenteId: dto.gerenteId,
      };
    }

    if (!dto.corretorId) {
      throw new ForbiddenException('Selecione o corretor da meta.');
    }
    const corretor = await this.prisma.user.findFirst({
      where: {
        id: dto.corretorId,
        tenantId,
        role: { in: [Role.corretor, Role.treinee] },
        status: UserStatus.ativo,
      },
      select: { id: true },
    });
    if (!corretor) {
      throw new NotFoundException('Corretor ativo não encontrado.');
    }
    return {
      escopo: MetaEscopo.corretor,
      origem: MetaOrigem.admin,
      corretorId: dto.corretorId,
      gerenteId: null,
    };
  }

  private async findEditable(id: string, requester: AuthenticatedUser) {
    const tenantId = requireTenantId(requester);
    const meta = await this.prisma.meta.findFirst({
      where: { id, tenantId },
    });
    if (!meta) throw new NotFoundException('Meta não encontrada.');

    if (isPlatformAdmin(requester)) {
      if (meta.escopo !== MetaEscopo.imobiliaria) {
        throw new ForbiddenException(
          'O super admin só edita metas da empresa.',
        );
      }
      return meta;
    }

    if (!requesterHasModuleVerb(requester, 'metas', 'edit')) {
      throw new ForbiddenException('Você não tem permissão para editar metas.');
    }

    if (
      String(requester.role) === Role.admin &&
      meta.origem === MetaOrigem.admin
    ) {
      return meta;
    }

    const podeEditarPessoal =
      isCorretorLike(requester.role) &&
      meta.escopo === MetaEscopo.corretor &&
      meta.corretorId === requester.id &&
      meta.origem === MetaOrigem.pessoal;

    const podeEditarAtribuida =
      requester.role === Role.gerente &&
      meta.escopo === MetaEscopo.corretor &&
      meta.criadorId === requester.id &&
      meta.origem === MetaOrigem.gerente &&
      !!meta.corretorId &&
      (await this.teamScope.canAccessCorretor(requester, meta.corretorId));

    if (!podeEditarPessoal && !podeEditarAtribuida) {
      if (
        requesterHasModuleVerb(requester, 'metas', 'edit') &&
        !isCorretorLike(requester.role) &&
        requester.role !== Role.gerente
      ) {
        return meta;
      }
      throw new ForbiddenException('Você não pode alterar esta meta.');
    }
    return meta;
  }

  private getDefinicaoPeriodo(periodo: string, offset = 0) {
    const dataBrasil = new Date(Date.now() - BRASIL_UTC_OFFSET_MS);
    if (offset !== 0) {
      if (periodo === MetaPeriodo.diaria) {
        dataBrasil.setUTCDate(dataBrasil.getUTCDate() + offset);
      } else if (periodo === MetaPeriodo.semanal) {
        dataBrasil.setUTCDate(dataBrasil.getUTCDate() + offset * 7);
      } else if (periodo === MetaPeriodo.trimestral) {
        dataBrasil.setUTCMonth(dataBrasil.getUTCMonth() + offset * 3);
      } else if (periodo === MetaPeriodo.semestral) {
        dataBrasil.setUTCMonth(dataBrasil.getUTCMonth() + offset * 6);
      } else if (periodo === MetaPeriodo.anual) {
        dataBrasil.setUTCFullYear(dataBrasil.getUTCFullYear() + offset);
      } else {
        dataBrasil.setUTCMonth(dataBrasil.getUTCMonth() + offset);
      }
    }
    const ano = dataBrasil.getUTCFullYear();
    const mes = dataBrasil.getUTCMonth();
    const dia = dataBrasil.getUTCDate();
    let inicioLocal: Date;
    let fimLocal: Date;

    if (periodo === MetaPeriodo.diaria) {
      inicioLocal = new Date(Date.UTC(ano, mes, dia));
      fimLocal = new Date(Date.UTC(ano, mes, dia + 1));
    } else if (periodo === MetaPeriodo.semanal) {
      const segunda = dia - ((dataBrasil.getUTCDay() + 6) % 7);
      inicioLocal = new Date(Date.UTC(ano, mes, segunda));
      fimLocal = new Date(Date.UTC(ano, mes, segunda + 7));
    } else if (periodo === MetaPeriodo.trimestral) {
      const mesInicioTrimestre = Math.floor(mes / 3) * 3;
      inicioLocal = new Date(Date.UTC(ano, mesInicioTrimestre, 1));
      fimLocal = new Date(Date.UTC(ano, mesInicioTrimestre + 3, 1));
    } else if (periodo === MetaPeriodo.semestral) {
      const mesInicioSemestre = mes < 6 ? 0 : 6;
      inicioLocal = new Date(Date.UTC(ano, mesInicioSemestre, 1));
      fimLocal = new Date(Date.UTC(ano, mesInicioSemestre + 6, 1));
    } else if (periodo === MetaPeriodo.anual) {
      inicioLocal = new Date(Date.UTC(ano, 0, 1));
      fimLocal = new Date(Date.UTC(ano + 1, 0, 1));
    } else {
      // mensal (padrão)
      inicioLocal = new Date(Date.UTC(ano, mes, 1));
      fimLocal = new Date(Date.UTC(ano, mes + 1, 1));
    }

    return {
      inicio: new Date(inicioLocal.getTime() + BRASIL_UTC_OFFSET_MS),
      fim: new Date(fimLocal.getTime() + BRASIL_UTC_OFFSET_MS),
    };
  }

  /**
   * IDs cujas vendas contam na meta.
   * `null` = imobiliária: todas as vendas do tenant (alinhado à tela Vendas).
   */
  private async resolveCorretorIdsForMeta(meta: {
    escopo: MetaEscopo;
    corretorId: string | null;
    gerenteId: string | null;
    tenantId?: string;
  }, tenantId: string): Promise<string[] | null> {
    if (meta.escopo === MetaEscopo.corretor) {
      return meta.corretorId ? [meta.corretorId] : [];
    }
    if (meta.escopo === MetaEscopo.gerente) {
      if (!meta.gerenteId) return [];
      const equipe = await this.prisma.equipe.findFirst({
        where: { tenantId, gerenteId: meta.gerenteId },
        select: {
          membros: {
            where: {
              role: { in: [Role.corretor, Role.treinee] },
              status: UserStatus.ativo,
            },
            select: { id: true },
          },
        },
      });
      const memberIds = equipe?.membros.map((m) => m.id) ?? [];
      // Inclui o próprio gerente (vendas creditadas a ele)
      return Array.from(new Set([meta.gerenteId, ...memberIds]));
    }
    // imobiliaria → todo o tenant (admin/gerente/corretor/treinee)
    return null;
  }

  private async withProgress<
    T extends {
      escopo: MetaEscopo;
      corretorId: string | null;
      gerenteId: string | null;
      tipo: MetaTipo;
      inicio: Date;
      fim: Date;
      valor: number | Prisma.Decimal;
    },
  >(meta: T, tenantId: string) {
    // null = escopo imobiliária: todas as vendas do tenant
    const corretorIds = await this.resolveCorretorIdsForMeta(meta, tenantId);
    let atual = 0;
    const valor = Number(meta.valor);
    const recorrencia =
      'recorrencia' in meta
        ? (meta.recorrencia as { ativa?: boolean } | null)
        : null;

    if (corretorIds !== null && corretorIds.length === 0) {
      return {
        ...meta,
        valor,
        atual: 0,
        recorrente: Boolean(recorrencia?.ativa),
        percentual: 0,
      };
    }

    const creditedTo =
      corretorIds === null
        ? {}
        : documentacaoVinculadaAoCorretorWhere(corretorIds);

    if (meta.tipo === MetaTipo.leads) {
      atual = await this.prisma.lead.count({
        where: {
          tenantId,
          tipo: 'lead',
          createdAt: { gte: meta.inicio, lt: meta.fim },
          ...(corretorIds === null ? {} : { corretorId: { in: corretorIds } }),
        },
      });
    } else if (meta.tipo === MetaTipo.ligacoes) {
      atual = await this.prisma.triagemEvent.count({
        where: {
          tipo: 'ligacao',
          createdAt: { gte: meta.inicio, lt: meta.fim },
          lead: { tenantId },
          ...(corretorIds === null ? {} : { autorId: { in: corretorIds } }),
        },
      });
    } else if (meta.tipo === MetaTipo.agendamentos) {
      atual = await contarVisitasEReunioes(
        this.prisma,
        tenantId,
        meta.inicio,
        meta.fim,
        corretorIds,
      );
    } else if (meta.tipo === MetaTipo.documentacoes) {
      atual = await this.prisma.documentacao.count({
        where: {
          tenantId,
          createdAt: { gte: meta.inicio, lt: meta.fim },
          AND: [documentacaoOperacionalWhere()],
          ...(corretorIds === null
            ? {}
            : documentacaoVinculadaAoCorretorWhere(corretorIds)),
        },
      });
    } else if (meta.tipo === MetaTipo.vendas) {
      const docs = await this.prisma.documentacao.findMany({
        where: {
          tenantId,
          AND: [
            documentacaoOperacionalWhere(),
            ...(corretorIds === null ? [] : [creditedTo]),
            documentacaoVendaNoPeriodoWhere({
              inicio: meta.inicio,
              fim: meta.fim,
            }),
          ],
        },
        select: { id: true, status2: true },
      });
      const seen = new Set<string>();
      atual = 0;
      for (const doc of docs) {
        if (status2Group(doc.status2) !== 'vendido' || seen.has(doc.id)) continue;
        seen.add(doc.id);
        atual += 1;
      }
    } else {
      const docsVgv = await this.prisma.documentacao.findMany({
        where: {
          tenantId,
          AND: [
            documentacaoOperacionalWhere(),
            ...(corretorIds === null ? [] : [creditedTo]),
            documentacaoVendaNoPeriodoWhere({
              inicio: meta.inicio,
              fim: meta.fim,
            }),
          ],
        },
        select: {
          status2: true,
          vgv: true,
          corretorId: true,
          gerenteId: true,
          lead: { select: { corretorId: true } },
          participantes: { select: { userId: true, papel: true, percentualVgv: true } },
        },
      });
      atual = docsVgv
        .filter((row) => status2Group(row.status2) === 'vendido')
        .reduce(
          (total, row) =>
            total +
            vgvCreditadoParaUsuarios(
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
              corretorIds,
            ),
          0,
        );
    }

    return {
      ...meta,
      valor,
      atual,
      recorrente: Boolean(recorrencia?.ativa),
      percentual:
        valor <= 0 ? 0 : Math.min(100, Math.round((atual / valor) * 100)),
    };
  }
}

function normalizeTitulo(raw: string | undefined) {
  return (raw ?? '').trim().slice(0, 80);
}

function normalizarValorMeta(tipo: string, valor: number) {
  if (!Number.isFinite(valor) || valor <= 0) {
    throw new BadRequestException('O valor da meta deve ser maior que zero.');
  }
  if (tipo !== MetaTipo.vgv) {
    if (!Number.isInteger(valor)) {
      throw new BadRequestException(
        'O valor da meta deve ser um número inteiro.',
      );
    }
    return valor;
  }
  return Math.round(valor * 100) / 100;
}
