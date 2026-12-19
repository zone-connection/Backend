import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, ProspectActivityStatus } from '@prisma/client';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { PrismaService } from '../prisma/prisma.service';
import { CrmComercialCatalogService } from './crm-comercial-catalog.service';
import { ListActivitiesQueryDto, UpsertActivityDto } from './crm-comercial.dto';
import { isActivityOverdue, isActivityToday, pageParams } from './crm-comercial.rules';

@Injectable()
export class CrmComercialActivityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: CrmComercialCatalogService,
  ) {}

  async resumo() {
    await this.catalog.ensureDefaults();
    const today = new Date().toISOString().slice(0, 10);
    const todayDate = new Date(`${today}T00:00:00.000Z`);
    const [pendentes, hoje, atrasadas, concluidas] = await Promise.all([
      this.prisma.prospectActivity.count({ where: { status: 'pendente' } }),
      this.prisma.prospectActivity.count({ where: { status: 'pendente', data: todayDate } }),
      this.prisma.prospectActivity.count({
        where: { status: 'pendente', data: { lt: todayDate } },
      }),
      this.prisma.prospectActivity.count({ where: { status: 'concluida' } }),
    ]);
    return { pendentes, hoje, atrasadas, concluidas };
  }

  async list(query: ListActivitiesQueryDto) {
    await this.catalog.ensureDefaults();
    const { page, pageSize, skip } = pageParams(query.page, query.pageSize);
    const where: Prisma.ProspectActivityWhereInput = {};
    if (query.status) where.status = query.status;
    if (query.typeId) where.typeId = query.typeId;
    if (query.responsavelId) where.responsavelId = query.responsavelId;
    if (query.companyId) where.companyId = query.companyId;
    if (query.q?.trim()) {
      const q = query.q.trim();
      where.OR = [
        { titulo: { contains: q, mode: 'insensitive' } },
        { descricao: { contains: q, mode: 'insensitive' } },
        { company: { nome: { contains: q, mode: 'insensitive' } } },
        { contact: { nome: { contains: q, mode: 'insensitive' } } },
      ];
    }
    if (query.recorte === 'hoje') {
      const today = new Date().toISOString().slice(0, 10);
      where.status = 'pendente';
      where.data = new Date(`${today}T00:00:00.000Z`);
    }
    if (query.recorte === 'atrasada') {
      const today = new Date().toISOString().slice(0, 10);
      where.status = 'pendente';
      where.data = { lt: new Date(`${today}T00:00:00.000Z`) };
    }
    if (!query.recorte && (query.de || query.ate)) {
      where.data = {};
      if (query.de) where.data.gte = new Date(`${query.de.slice(0, 10)}T00:00:00.000Z`);
      if (query.ate) where.data.lte = new Date(`${query.ate.slice(0, 10)}T00:00:00.000Z`);
    }
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.prospectActivity.count({ where }),
      this.prisma.prospectActivity.findMany({
        where,
        include: {
          type: true,
          company: { select: { id: true, nome: true, cidade: true, estado: true } },
          contact: { select: { id: true, nome: true } },
          responsavel: { select: { id: true, name: true } },
        },
        orderBy: [{ data: 'asc' }, { horario: 'asc' }],
        skip,
        take: pageSize,
      }),
    ]);
    const now = new Date();
    return {
      page,
      pageSize,
      total,
      items: rows.map((row) => ({
        ...row,
        atrasada: isActivityOverdue(row.status, row.data, row.horario, now),
        hoje: isActivityToday(row.status, row.data, now),
      })),
    };
  }

  async create(dto: UpsertActivityDto, user: AuthenticatedUser) {
    await this.catalog.ensureDefaults();
    await this.assertLinks(dto);
    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.prospectActivity.create({
        data: {
          companyId: dto.companyId,
          typeId: dto.typeId,
          titulo: dto.titulo.trim(),
          descricao: dto.descricao?.trim() || '',
          data: new Date(`${dto.data.slice(0, 10)}T00:00:00.000Z`),
          horario: dto.horario?.trim() || '',
          contactId: dto.contactId || null,
          responsavelId: dto.responsavelId || user.id,
          status: (dto.status ?? 'pendente') as ProspectActivityStatus,
        },
      });
      await tx.prospectInteraction.create({
        data: {
          companyId: dto.companyId,
          contactId: dto.contactId || null,
          autorId: user.id,
          tipo: 'atividade',
          descricao: `Atividade agendada: ${row.titulo}.`,
        },
      });
      await tx.prospectOpportunity.updateMany({
        where: { companyId: dto.companyId },
        data: { semProximaAcao: '' },
      });
      return row;
    });
    return created;
  }

  async update(id: string, dto: UpsertActivityDto, user: AuthenticatedUser) {
    const current = await this.prisma.prospectActivity.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Atividade não encontrada.');
    await this.assertLinks(dto);
    const nextDate = dto.data.slice(0, 10);
    const prevDate = current.data.toISOString().slice(0, 10);
    const rescheduled = nextDate !== prevDate || (dto.horario ?? '') !== current.horario;
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.prospectActivity.update({
        where: { id },
        data: {
          companyId: dto.companyId,
          typeId: dto.typeId,
          titulo: dto.titulo.trim(),
          descricao: dto.descricao?.trim() || '',
          data: new Date(`${nextDate}T00:00:00.000Z`),
          horario: dto.horario?.trim() || '',
          contactId: dto.contactId || null,
          responsavelId: dto.responsavelId || current.responsavelId,
          ...(dto.status ? { status: dto.status as ProspectActivityStatus } : {}),
        },
      });
      if (rescheduled) {
        await tx.prospectInteraction.create({
          data: {
            companyId: row.companyId,
            autorId: user.id,
            tipo: 'atividade',
            descricao: `Atividade reagendada: ${row.titulo} para ${nextDate}${row.horario ? ` ${row.horario}` : ''}.`,
          },
        });
      }
      return row;
    });
  }

  async complete(id: string, user: AuthenticatedUser) {
    const current = await this.prisma.prospectActivity.findUnique({
      where: { id },
      include: { type: true },
    });
    if (!current) throw new NotFoundException('Atividade não encontrada.');
    if (current.status === 'concluida') return current;
    const now = new Date();
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.prospectActivity.update({
        where: { id },
        data: { status: 'concluida', concluidaEm: now },
      });
      await tx.prospectInteraction.create({
        data: {
          companyId: current.companyId,
          contactId: current.contactId,
          autorId: user.id,
          tipo: current.type.nome.toLowerCase().includes('demonstr')
            ? 'demonstracao'
            : 'atividade',
          descricao: `Atividade concluída: ${current.titulo}.`,
          ocorreuEm: now,
        },
      });
      await tx.prospectOpportunity.updateMany({
        where: { companyId: current.companyId },
        data: { ultimoContatoEm: now },
      });
      return row;
    });
  }

  async cancel(id: string, user: AuthenticatedUser) {
    const current = await this.prisma.prospectActivity.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Atividade não encontrada.');
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.prospectActivity.update({
        where: { id },
        data: { status: 'cancelada' },
      });
      await tx.prospectInteraction.create({
        data: {
          companyId: current.companyId,
          autorId: user.id,
          tipo: 'atividade',
          descricao: `Atividade cancelada: ${current.titulo}.`,
        },
      });
      return row;
    });
  }

  private async assertLinks(dto: UpsertActivityDto) {
    const company = await this.prisma.prospectCompany.findUnique({ where: { id: dto.companyId } });
    if (!company) throw new BadRequestException('Imobiliária não encontrada.');
    const type = await this.prisma.prospectActivityType.findUnique({ where: { id: dto.typeId } });
    if (!type) throw new BadRequestException('Tipo de atividade inválido.');
    if (dto.contactId) {
      const contact = await this.prisma.prospectContact.findFirst({
        where: { id: dto.contactId, companyId: dto.companyId },
      });
      if (!contact) throw new BadRequestException('Contato não pertence a esta imobiliária.');
    }
  }
}
