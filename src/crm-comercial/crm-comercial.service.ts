import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  ProspectPotencial,
  Role,
} from '@prisma/client';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { PrismaService } from '../prisma/prisma.service';
import { CrmComercialCatalogService } from './crm-comercial-catalog.service';
import {
  CreateInteractionDto,
  CreateObjectionDto,
  ListCompaniesQueryDto,
  MoveOpportunityDto,
  UpsertCompanyDto,
  UpsertContactDto,
} from './crm-comercial.dto';
import {
  digitsOnly,
  normalizeName,
  pageParams,
} from './crm-comercial.rules';

const companyInclude = {
  source: true,
  contatos: { orderBy: [{ principal: 'desc' as const }, { nome: 'asc' as const }] },
  oportunidade: {
    include: {
      stage: true,
      responsavel: { select: { id: true, name: true } },
      lossReason: true,
    },
  },
} satisfies Prisma.ProspectCompanyInclude;

@Injectable()
export class CrmComercialService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CrmComercialCatalogService,
  ) {}

  async responsaveis() {
    return this.prisma.user.findMany({
      where: { role: Role.super_admin, status: 'ativo' },
      select: { id: true, name: true, email: true },
      orderBy: { name: 'asc' },
    });
  }

  async resumo() {
    await this.catalog.ensureDefaults();
    const limite = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const ativa = { oportunidade: { stage: { kind: { not: 'perdido' as const } } } };
    const [total, potencialAlto, semDecisor, semProxima, naoContatadas, semRetorno, perdidas] =
      await Promise.all([
        this.prisma.prospectCompany.count({ where: ativa }),
        this.prisma.prospectCompany.count({ where: { ...ativa, potencial: 'alto' } }),
        this.prisma.prospectCompany.count({
          where: { ...ativa, contatos: { none: { decisor: true } } },
        }),
        this.prisma.prospectCompany.count({
          where: {
            atividades: { none: { status: 'pendente' } },
            oportunidade: { semProximaAcao: '', stage: { kind: 'aberto' } },
          },
        }),
        this.prisma.prospectCompany.count({
          where: { oportunidade: { stage: { slug: 'nao-contatado' } } },
        }),
        this.prisma.prospectCompany.count({
          where: {
            oportunidade: {
              stage: { kind: 'aberto', slug: { not: 'nao-contatado' } },
              OR: [{ ultimoContatoEm: null }, { ultimoContatoEm: { lt: limite } }],
            },
          },
        }),
        this.prisma.prospectCompany.count({
          where: { oportunidade: { stage: { kind: 'perdido' } } },
        }),
      ]);
    return { total, potencialAlto, semDecisor, semProxima, naoContatadas, semRetorno, perdidas };
  }

  async listCompanies(query: ListCompaniesQueryDto) {
    await this.catalog.ensureDefaults();
    const { page, pageSize, skip } = pageParams(query.page, query.pageSize);
    const where: Prisma.ProspectCompanyWhereInput = {};
    if (query.q?.trim()) {
      const q = query.q.trim();
      where.OR = [
        { nome: { contains: q, mode: 'insensitive' } },
        { cidade: { contains: q, mode: 'insensitive' } },
        { cnpj: { contains: q, mode: 'insensitive' } },
        { sistemaAtual: { contains: q, mode: 'insensitive' } },
      ];
    }
    if (query.cidade?.trim()) where.cidade = { equals: query.cidade.trim(), mode: 'insensitive' };
    if (query.estado?.trim()) where.estado = { equals: query.estado.trim().toUpperCase() };
    if (query.potencial) where.potencial = query.potencial;
    if (query.interesse) where.interesse = query.interesse;
    if (query.sourceId) where.sourceId = query.sourceId;
    if (query.sistema?.trim()) {
      where.sistemaAtual = { contains: query.sistema.trim(), mode: 'insensitive' };
    }
    if (query.semDecisor === 'true') {
      where.contatos = { none: { decisor: true } };
    }
    const oportunidade: Prisma.ProspectOpportunityWhereInput = {};
    if (query.perdidas === 'true') oportunidade.stage = { kind: 'perdido' };
    else if (!query.stageId) oportunidade.stage = { kind: { not: 'perdido' } };
    if (query.stageId) oportunidade.stageId = query.stageId;
    if (query.semProxima === 'true') {
      where.atividades = { none: { status: 'pendente' } };
      oportunidade.semProximaAcao = '';
      oportunidade.stage = { kind: 'aberto' };
    }
    if (query.semRetorno === 'true') {
      const limite = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      oportunidade.stage = { kind: 'aberto', slug: { not: 'nao-contatado' } };
      oportunidade.OR = [{ ultimoContatoEm: null }, { ultimoContatoEm: { lt: limite } }];
    }
    if (Object.keys(oportunidade).length > 0) where.oportunidade = oportunidade;

    const orderBy: Prisma.ProspectCompanyOrderByWithRelationInput[] =
      query.sort === 'nome'
        ? [{ nome: 'asc' }]
        : query.sort === 'createdAt'
          ? [{ createdAt: 'desc' }]
          : [{ potencial: 'desc' }, { nome: 'asc' }];

    const [total, items] = await this.prisma.$transaction([
      this.prisma.prospectCompany.count({ where }),
      this.prisma.prospectCompany.findMany({
        where,
        include: companyInclude,
        orderBy,
        skip,
        take: pageSize,
      }),
    ]);

    const ids = items.map((item) => item.id);
    const pending = ids.length
      ? await this.prisma.prospectActivity.findMany({
          where: { companyId: { in: ids }, status: 'pendente' },
          orderBy: [{ data: 'asc' }, { horario: 'asc' }],
          include: { type: true },
        })
      : [];
    const nextByCompany = new Map<string, (typeof pending)[number]>();
    for (const activity of pending) {
      if (!nextByCompany.has(activity.companyId)) nextByCompany.set(activity.companyId, activity);
    }

    return {
      page,
      pageSize,
      total,
      items: items.map((item) => ({
        ...item,
        proximaAtividade: nextByCompany.get(item.id) ?? null,
        temDecisor: item.contatos.some((contato) => contato.decisor),
      })),
    };
  }

  async getCompany(id: string) {
    await this.catalog.ensureDefaults();
    const company = await this.prisma.prospectCompany.findUnique({
      where: { id },
      include: {
        ...companyInclude,
        interacoes: {
          orderBy: { ocorreuEm: 'desc' },
          include: {
            autor: { select: { id: true, name: true } },
            contact: { select: { id: true, nome: true } },
          },
        },
        atividades: {
          orderBy: [{ data: 'desc' }, { horario: 'desc' }],
          include: {
            type: true,
            contact: { select: { id: true, nome: true } },
            responsavel: { select: { id: true, name: true } },
          },
        },
        objecoes: {
          orderBy: { createdAt: 'desc' },
          include: {
            type: true,
            contact: { select: { id: true, nome: true } },
            autor: { select: { id: true, name: true } },
          },
        },
      },
    });
    if (!company) throw new NotFoundException('Imobiliária não encontrada.');
    return company;
  }

  async createCompany(dto: UpsertCompanyDto, user: AuthenticatedUser) {
    await this.catalog.ensureDefaults();
    const payload = this.companyData(dto);
    await this.assertUnique(payload.nomeNorm, payload.cidade, payload.cnpjDigits);
    const stage = await this.prisma.prospectStage.findFirst({
      where: { ativo: true, kind: 'aberto' },
      orderBy: { ordem: 'asc' },
    });
    if (!stage) throw new BadRequestException('Cadastre ao menos uma etapa aberta no funil.');

    const created = await this.prisma.$transaction(async (tx) => {
      const company = await tx.prospectCompany.create({ data: payload });
      await tx.prospectOpportunity.create({
        data: {
          companyId: company.id,
          stageId: stage.id,
          responsavelId: dto.responsavelId || user.id,
          semProximaAcao: dto.semProximaAcao?.trim() || '',
        },
      });
      await this.saveCompanyWhatsapp(tx, company.id, dto.whatsapp);
      await tx.prospectInteraction.create({
        data: {
          companyId: company.id,
          autorId: user.id,
          tipo: 'cadastro',
          descricao: 'Imobiliária cadastrada no CRM Comercial.',
        },
      });
      return company.id;
    });
    return this.getCompany(created);
  }

  async updateCompany(id: string, dto: UpsertCompanyDto, user: AuthenticatedUser) {
    const current = await this.prisma.prospectCompany.findUnique({
      where: { id },
      include: { oportunidade: true },
    });
    if (!current) throw new NotFoundException('Imobiliária não encontrada.');
    const payload = this.companyData(dto);
    if (dto.site === undefined) payload.site = current.site;
    await this.assertUnique(payload.nomeNorm, payload.cidade, payload.cnpjDigits, id);

    await this.prisma.$transaction(async (tx) => {
      await tx.prospectCompany.update({ where: { id }, data: payload });
      await this.saveCompanyWhatsapp(tx, id, dto.whatsapp);
      if (current.oportunidade) {
        await tx.prospectOpportunity.update({
          where: { id: current.oportunidade.id },
          data: {
            ...(dto.responsavelId !== undefined ? { responsavelId: dto.responsavelId } : {}),
            ...(dto.semProximaAcao !== undefined
              ? { semProximaAcao: dto.semProximaAcao.trim() }
              : {}),
          },
        });
      }
      await tx.prospectInteraction.create({
        data: {
          companyId: id,
          autorId: user.id,
          tipo: 'outra',
          descricao: 'Cadastro da imobiliária atualizado.',
        },
      });
    });
    return this.getCompany(id);
  }

  async deleteCompany(id: string) {
    const current = await this.prisma.prospectCompany.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Imobiliária não encontrada.');
    await this.prisma.prospectCompany.delete({ where: { id } });
    return { ok: true };
  }

  async createContact(companyId: string, dto: UpsertContactDto) {
    await this.requireCompany(companyId);
    const contact = await this.prisma.$transaction(async (tx) => {
      if (dto.principal) {
        await tx.prospectContact.updateMany({
          where: { companyId },
          data: { principal: false },
        });
      }
      return tx.prospectContact.create({
        data: { companyId, ...this.contactData(dto) },
      });
    });
    return contact;
  }

  async updateContact(id: string, dto: UpsertContactDto) {
    const current = await this.prisma.prospectContact.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Contato não encontrado.');
    return this.prisma.$transaction(async (tx) => {
      if (dto.principal) {
        await tx.prospectContact.updateMany({
          where: { companyId: current.companyId, id: { not: id } },
          data: { principal: false },
        });
      }
      return tx.prospectContact.update({
        where: { id },
        data: this.contactData(dto),
      });
    });
  }

  async deleteContact(id: string) {
    const current = await this.prisma.prospectContact.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Contato não encontrado.');
    await this.prisma.prospectContact.delete({ where: { id } });
    return { ok: true };
  }

  async createInteraction(companyId: string, dto: CreateInteractionDto, user: AuthenticatedUser) {
    await this.requireCompany(companyId);
    if (dto.contactId) await this.requireContact(companyId, dto.contactId);
    const ocorreuEm = dto.ocorreuEm ? new Date(dto.ocorreuEm) : new Date();
    const interaction = await this.prisma.$transaction(async (tx) => {
      const row = await tx.prospectInteraction.create({
        data: {
          companyId,
          contactId: dto.contactId || null,
          autorId: user.id,
          tipo: dto.tipo,
          descricao: dto.descricao.trim(),
          ocorreuEm,
        },
      });
      await tx.prospectOpportunity.updateMany({
        where: { companyId },
        data: { ultimoContatoEm: ocorreuEm },
      });
      return row;
    });
    return interaction;
  }

  async createObjection(companyId: string, dto: CreateObjectionDto, user: AuthenticatedUser) {
    await this.requireCompany(companyId);
    if (dto.contactId) await this.requireContact(companyId, dto.contactId);
    return this.prisma.$transaction(async (tx) => {
      const objection = await tx.prospectObjection.create({
        data: {
          companyId,
          contactId: dto.contactId || null,
          typeId: dto.typeId || null,
          autorId: user.id,
          descricao: dto.descricao.trim(),
          observacoes: dto.observacoes?.trim() || '',
        },
      });
      await tx.prospectInteraction.create({
        data: {
          companyId,
          contactId: dto.contactId || null,
          autorId: user.id,
          tipo: 'objecao',
          descricao: `Objeção registrada: ${dto.descricao.trim()}`,
        },
      });
      return objection;
    });
  }

  async funnel() {
    await this.catalog.ensureDefaults();
    const stages = await this.prisma.prospectStage.findMany({
      where: { ativo: true, kind: { not: 'perdido' } },
      orderBy: { ordem: 'asc' },
    });
    const opportunities = await this.prisma.prospectOpportunity.findMany({
      where: { stage: { ativo: true, kind: { not: 'perdido' } } },
      include: {
        stage: true,
        lossReason: true,
        responsavel: { select: { id: true, name: true } },
        company: {
          include: {
            source: true,
            contatos: { where: { principal: true }, take: 1 },
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
    });
    const pending = await this.prisma.prospectActivity.findMany({
      where: { status: 'pendente' },
      orderBy: [{ data: 'asc' }, { horario: 'asc' }],
      include: { type: true },
    });
    const nextByCompany = new Map<string, (typeof pending)[number]>();
    for (const activity of pending) {
      if (!nextByCompany.has(activity.companyId)) nextByCompany.set(activity.companyId, activity);
    }
    return {
      stages: stages.map((stage) => ({
        ...stage,
        cards: opportunities
          .filter((item) => item.stageId === stage.id)
          .map((item) => ({
            id: item.id,
            companyId: item.companyId,
            nome: item.company.nome,
            cidade: item.company.cidade,
            estado: item.company.estado,
            potencial: item.company.potencial,
            contatoPrincipal: item.company.contatos[0]?.nome ?? '',
            telefone: item.company.contatos[0]?.telefone ?? '',
            whatsapp: item.company.contatos[0]?.whatsapp ?? '',
            sistemaAtual: item.company.sistemaAtual,
            responsavel: item.responsavel,
            ultimoContatoEm: item.ultimoContatoEm,
            proximaAtividade: nextByCompany.get(item.companyId) ?? null,
            semProximaAcao: item.semProximaAcao,
            origem: item.company.source?.nome ?? '',
          })),
      })),
    };
  }

  async moveOpportunity(id: string, dto: MoveOpportunityDto, user: AuthenticatedUser) {
    const opportunity = await this.prisma.prospectOpportunity.findUnique({
      where: { id },
      include: { stage: true, company: true },
    });
    if (!opportunity) throw new NotFoundException('Oportunidade não encontrada.');
    const target = await this.prisma.prospectStage.findUnique({ where: { id: dto.stageId } });
    if (!target || !target.ativo) throw new BadRequestException('Etapa inválida.');
    if (target.id === opportunity.stageId) return this.getCompany(opportunity.companyId);

    if (target.kind === 'perdido' && !dto.lossReasonId) {
      throw new BadRequestException('Informe o motivo da perda.');
    }
    if (target.kind === 'perdido' && dto.lossReasonId) {
      const reason = await this.prisma.prospectLossReason.findUnique({
        where: { id: dto.lossReasonId },
      });
      if (!reason) throw new BadRequestException('Motivo de perda inválido.');
    }

    const justification = (dto.semProximaAcao ?? opportunity.semProximaAcao).trim();

    if (dto.tenantId) {
      const tenant = await this.prisma.tenant.findUnique({ where: { id: dto.tenantId } });
      if (!tenant) throw new BadRequestException('Cliente da plataforma não encontrado.');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.prospectOpportunity.update({
        where: { id },
        data: {
          stageId: target.id,
          semProximaAcao: justification,
          lossReasonId: target.kind === 'perdido' ? dto.lossReasonId : null,
          lossNote: target.kind === 'perdido' ? dto.lossNote?.trim() || '' : '',
          convertidaEm:
            target.kind === 'convertido'
              ? opportunity.convertidaEm ?? new Date()
              : target.kind === 'aberto'
                ? null
                : opportunity.convertidaEm,
          tenantId:
            target.kind === 'convertido'
              ? dto.tenantId ?? opportunity.tenantId
              : opportunity.tenantId,
        },
      });
      await tx.prospectInteraction.create({
        data: {
          companyId: opportunity.companyId,
          autorId: user.id,
          tipo: 'etapa',
          descricao: `Etapa alterada de ${opportunity.stage.nome} para ${target.nome}.`,
        },
      });
    });
    return this.getCompany(opportunity.companyId);
  }

  private async saveCompanyWhatsapp(
    tx: Prisma.TransactionClient,
    companyId: string,
    whatsapp: string | undefined,
  ) {
    if (whatsapp === undefined) return;
    const value = whatsapp.trim();
    const principal = await tx.prospectContact.findFirst({
      where: { companyId, principal: true },
    });
    if (principal) {
      await tx.prospectContact.update({
        where: { id: principal.id },
        data: { whatsapp: value },
      });
      return;
    }
    if (!value) return;
    await tx.prospectContact.create({
      data: {
        companyId,
        nome: 'Contato principal',
        whatsapp: value,
        telefone: value,
        principal: true,
      },
    });
  }

  private companyData(dto: UpsertCompanyDto) {
    const nome = dto.nome.trim();
    const cidade = (dto.cidade ?? '').trim();
    const cnpjDigits = digitsOnly(dto.cnpj);
    return {
      nome,
      nomeNorm: normalizeName(nome),
      cnpj: dto.cnpj?.trim() || null,
      cnpjDigits: cnpjDigits || null,
      cidade,
      estado: (dto.estado ?? '').trim().toUpperCase(),
      site: dto.site?.trim() || '',
      instagram: dto.instagram?.trim() || '',
      qtdCorretores: dto.qtdCorretores ?? null,
      sistemaAtual: dto.sistemaAtual?.trim() || '',
      sourceId: dto.sourceId || null,
      potencial: (dto.potencial ?? 'medio') as ProspectPotencial,
      interesse: (dto.interesse ?? 'medio') as ProspectPotencial,
      observacoes: dto.observacoes?.trim() || '',
    };
  }

  private contactData(dto: UpsertContactDto) {
    return {
      nome: dto.nome.trim(),
      cargo: dto.cargo?.trim() || '',
      telefone: dto.telefone?.trim() || '',
      whatsapp: dto.whatsapp?.trim() || '',
      email: dto.email?.trim() || '',
      observacoes: dto.observacoes?.trim() || '',
      principal: dto.principal ?? false,
      decisor: dto.decisor ?? false,
    };
  }

  private async assertUnique(
    nomeNorm: string,
    cidade: string,
    cnpjDigits: string | null,
    ignoreId?: string,
  ) {
    if (cnpjDigits) {
      const byCnpj = await this.prisma.prospectCompany.findFirst({
        where: { cnpjDigits, ...(ignoreId ? { id: { not: ignoreId } } : {}) },
      });
      if (byCnpj) {
        throw new ConflictException('Já existe uma imobiliária com este CNPJ.');
      }
    }
    const byName = await this.prisma.prospectCompany.findFirst({
      where: {
        nomeNorm,
        cidade: { equals: cidade, mode: 'insensitive' },
        ...(ignoreId ? { id: { not: ignoreId } } : {}),
      },
    });
    if (byName) {
      throw new ConflictException('Já existe uma imobiliária com este nome nesta cidade.');
    }
  }

  private async requireCompany(id: string) {
    const row = await this.prisma.prospectCompany.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Imobiliária não encontrada.');
    return row;
  }

  private async requireContact(companyId: string, contactId: string) {
    const row = await this.prisma.prospectContact.findFirst({
      where: { id: contactId, companyId },
    });
    if (!row) throw new BadRequestException('Contato não pertence a esta imobiliária.');
    return row;
  }
}
