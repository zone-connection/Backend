import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, ProspectStageKind } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { UpsertCatalogDto } from './crm-comercial.dto';
import {
  DEFAULT_ACTIVITY_TYPES,
  DEFAULT_LOSS_REASONS,
  DEFAULT_OBJECTION_TYPES,
  DEFAULT_SOURCES,
  DEFAULT_STAGES,
  slugify,
} from './crm-comercial.rules';

@Injectable()
export class CrmComercialCatalogService {
  constructor(private readonly prisma: PrismaService) {}

  async ensureDefaults() {
    const stageCount = await this.prisma.prospectStage.count();
    if (stageCount === 0) {
      await this.prisma.prospectStage.createMany({
        data: DEFAULT_STAGES.map((stage) => ({
          ...stage,
          kind: stage.kind as ProspectStageKind,
        })),
      });
    }
    if ((await this.prisma.prospectSource.count()) === 0) {
      await this.prisma.prospectSource.createMany({
        data: DEFAULT_SOURCES.map((nome) => ({ nome })),
      });
    }
    if ((await this.prisma.prospectLossReason.count()) === 0) {
      await this.prisma.prospectLossReason.createMany({
        data: DEFAULT_LOSS_REASONS.map((nome) => ({ nome })),
      });
    }
    if ((await this.prisma.prospectActivityType.count()) === 0) {
      await this.prisma.prospectActivityType.createMany({
        data: DEFAULT_ACTIVITY_TYPES.map((nome) => ({ nome })),
      });
    }
    if ((await this.prisma.prospectObjectionType.count()) === 0) {
      await this.prisma.prospectObjectionType.createMany({
        data: DEFAULT_OBJECTION_TYPES.map((nome) => ({ nome })),
      });
    }
  }

  async list() {
    await this.ensureDefaults();
    const [stages, sources, lossReasons, activityTypes, objectionTypes] =
      await Promise.all([
        this.prisma.prospectStage.findMany({ orderBy: { ordem: 'asc' } }),
        this.prisma.prospectSource.findMany({ orderBy: { nome: 'asc' } }),
        this.prisma.prospectLossReason.findMany({ orderBy: { nome: 'asc' } }),
        this.prisma.prospectActivityType.findMany({ orderBy: { nome: 'asc' } }),
        this.prisma.prospectObjectionType.findMany({ orderBy: { nome: 'asc' } }),
      ]);
    return { stages, sources, lossReasons, activityTypes, objectionTypes };
  }

  async createStage(dto: UpsertCatalogDto) {
    await this.ensureDefaults();
    const slugBase = slugify(dto.nome);
    const slug = await this.uniqueStageSlug(slugBase);
    const max = await this.prisma.prospectStage.aggregate({ _max: { ordem: true } });
    return this.prisma.prospectStage.create({
      data: {
        nome: dto.nome.trim(),
        slug,
        ordem: dto.ordem ?? (max._max.ordem ?? 0) + 1,
        cor: dto.cor?.trim() || '#079ED4',
        kind: (dto.kind ?? 'aberto') as ProspectStageKind,
        ativo: dto.ativo ?? true,
      },
    });
  }

  async updateStage(id: string, dto: UpsertCatalogDto) {
    await this.requireStage(id);
    return this.prisma.prospectStage.update({
      where: { id },
      data: {
        nome: dto.nome.trim(),
        ...(dto.cor !== undefined ? { cor: dto.cor.trim() || '#079ED4' } : {}),
        ...(dto.ordem !== undefined ? { ordem: dto.ordem } : {}),
        ...(dto.kind !== undefined ? { kind: dto.kind as ProspectStageKind } : {}),
        ...(dto.ativo !== undefined ? { ativo: dto.ativo } : {}),
      },
    });
  }

  async createNamed(
    kind: 'sources' | 'lossReasons' | 'activityTypes' | 'objectionTypes',
    dto: UpsertCatalogDto,
  ) {
    await this.ensureDefaults();
    const nome = dto.nome.trim();
    try {
      if (kind === 'sources') {
        return await this.prisma.prospectSource.create({ data: { nome, ativo: dto.ativo ?? true } });
      }
      if (kind === 'lossReasons') {
        return await this.prisma.prospectLossReason.create({ data: { nome, ativo: dto.ativo ?? true } });
      }
      if (kind === 'activityTypes') {
        return await this.prisma.prospectActivityType.create({ data: { nome, ativo: dto.ativo ?? true } });
      }
      return await this.prisma.prospectObjectionType.create({ data: { nome, ativo: dto.ativo ?? true } });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new BadRequestException('Já existe um item com este nome.');
      }
      throw err;
    }
  }

  async updateNamed(
    kind: 'sources' | 'lossReasons' | 'activityTypes' | 'objectionTypes',
    id: string,
    dto: UpsertCatalogDto,
  ) {
    const data = {
      nome: dto.nome.trim(),
      ...(dto.ativo !== undefined ? { ativo: dto.ativo } : {}),
    };
    try {
      if (kind === 'sources') {
        await this.requireNamed('prospectSource', id);
        return await this.prisma.prospectSource.update({ where: { id }, data });
      }
      if (kind === 'lossReasons') {
        await this.requireNamed('prospectLossReason', id);
        return await this.prisma.prospectLossReason.update({ where: { id }, data });
      }
      if (kind === 'activityTypes') {
        await this.requireNamed('prospectActivityType', id);
        return await this.prisma.prospectActivityType.update({ where: { id }, data });
      }
      await this.requireNamed('prospectObjectionType', id);
      return await this.prisma.prospectObjectionType.update({ where: { id }, data });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new BadRequestException('Já existe um item com este nome.');
      }
      throw err;
    }
  }

  private async uniqueStageSlug(base: string) {
    let slug = base;
    let n = 2;
    while (await this.prisma.prospectStage.findUnique({ where: { slug } })) {
      slug = `${base}-${n}`;
      n += 1;
    }
    return slug;
  }

  private async requireStage(id: string) {
    const row = await this.prisma.prospectStage.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Etapa não encontrada.');
    return row;
  }

  private async requireNamed(
    model: 'prospectSource' | 'prospectLossReason' | 'prospectActivityType' | 'prospectObjectionType',
    id: string,
  ) {
    const row =
      model === 'prospectSource'
        ? await this.prisma.prospectSource.findUnique({ where: { id } })
        : model === 'prospectLossReason'
          ? await this.prisma.prospectLossReason.findUnique({ where: { id } })
          : model === 'prospectActivityType'
            ? await this.prisma.prospectActivityType.findUnique({ where: { id } })
            : await this.prisma.prospectObjectionType.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Item não encontrado.');
    return row;
  }
}
