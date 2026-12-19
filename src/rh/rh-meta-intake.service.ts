import { Injectable, Logger } from '@nestjs/common';
import { Prisma, RhEtapa } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { isTenantOperationEnabled } from '../tenants/tenant-operation.util';
import type { MetaLeadField } from '../meta/meta-graph-api.service';
import type { MappedMetaLead } from '../meta/meta-lead-fields';

const ENCERRADAS: RhEtapa[] = [RhEtapa.desistente, RhEtapa.reprovado];

export type RhMetaAttribution = {
  campaignId: string | null;
  campaignName: string | null;
  formId: string | null;
  formName: string | null;
};

export type RhMetaSettleResult = {
  candidatoId: string;
  created: boolean;
  reengaged: boolean;
  duplicate: boolean;
};

function digits(value: string) {
  return value.replace(/\D/g, '');
}

function fieldValue(fields: MetaLeadField[], hints: string[]) {
  for (const field of fields) {
    const key = field.name
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_');
    if (!hints.some((hint) => key === hint || key.includes(hint))) continue;
    const value = field.values?.find((item) => item?.trim())?.trim();
    if (value) return value;
  }
  return '';
}

@Injectable()
export class RhMetaIntakeService {
  private readonly logger = new Logger(RhMetaIntakeService.name);

  constructor(private readonly prisma: PrismaService) {}

  async isRhForm(tenantId: string, formId?: string | null) {
    const id = formId?.trim();
    if (!id) return false;
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { modules: true },
    });
    const modules = (tenant?.modules ?? null) as Record<string, boolean> | null;
    if (!isTenantOperationEnabled(modules, 'rh')) return false;
    const row = await this.prisma.tenantMetaRhForm.findFirst({
      where: { tenantId, formId: id },
      select: { id: true },
    });
    return Boolean(row);
  }

  async candidatoIdByLeadgen(leadgenId: string) {
    const link = await this.prisma.rhCandidatoMetaLink.findUnique({
      where: { leadgenId },
      select: { candidatoId: true },
    });
    return link?.candidatoId ?? null;
  }

  async settle(params: {
    tenantId: string;
    pageId: string;
    leadgenId: string;
    mapped: MappedMetaLead;
    fields: MetaLeadField[];
    attribution: RhMetaAttribution | null;
  }): Promise<RhMetaSettleResult> {
    const existingLink = await this.candidatoIdByLeadgen(params.leadgenId);
    if (existingLink) {
      return {
        candidatoId: existingLink,
        created: false,
        reengaged: false,
        duplicate: true,
      };
    }

    const campanha =
      params.attribution?.campaignName?.trim() ||
      params.attribution?.formName?.trim() ||
      'Campanha';
    const formNome = params.attribution?.formName?.trim() || '';
    const formId = params.attribution?.formId?.trim() || null;
    const creci = fieldValue(params.fields, ['creci']).slice(0, 40);
    const experiencia = fieldValue(params.fields, [
      'experiencia',
      'experience',
      'tempo_de_experiencia',
    ]).slice(0, 4000);
    const origemLinha = [
      `Campanha: ${campanha}`,
      formNome ? `Formulário: ${formNome}` : null,
    ]
      .filter(Boolean)
      .join(' · ');

    const existente = await this.findExisting(params.tenantId, params.mapped);
    if (existente) {
      const reabrir = ENCERRADAS.includes(existente.etapa);
      const observacoes = existente.observacoes.includes(origemLinha)
        ? existente.observacoes
        : [existente.observacoes, origemLinha].filter(Boolean).join('\n');
      await this.prisma.rhCandidato.update({
        where: { id: existente.id },
        data: {
          observacoes: observacoes.slice(0, 4000),
          origem: existente.origem || 'Meta',
          campanhaNome: campanha.slice(0, 160),
          formId: formId ?? existente.formId,
          formNome: formNome || existente.formNome,
          ...(creci && !existente.creci ? { creci } : {}),
          ...(experiencia && !existente.experiencia
            ? { experiencia }
            : {}),
          ...(reabrir
            ? {
                etapa: RhEtapa.novo,
                encerradoEm: null,
                motivoEncerramento: '',
                encerradoPorId: null,
              }
            : {}),
        },
      });
      await this.prisma.rhCandidatoHistorico.create({
        data: {
          tenantId: params.tenantId,
          candidatoId: existente.id,
          deEtapa: existente.etapa,
          paraEtapa: reabrir ? RhEtapa.novo : existente.etapa,
          motivo: reabrir
            ? `Nova inscrição pela campanha ${campanha}`
            : `Nova inscrição pela campanha ${campanha}`,
        },
      });
      await this.createLink(existente.id, params, formId, formNome, campanha);
      this.logger.log(
        `Candidato reengajado candidatoId=${existente.id} leadgen_id=${params.leadgenId} tenantId=${params.tenantId}`,
      );
      return {
        candidatoId: existente.id,
        created: false,
        reengaged: true,
        duplicate: false,
      };
    }

    const created = await this.prisma.rhCandidato.create({
      data: {
        tenantId: params.tenantId,
        nome: params.mapped.nome.trim() || 'Candidato da campanha',
        telefone: params.mapped.telefone?.trim() ?? '',
        email: params.mapped.email?.trim().toLowerCase() ?? '',
        creci: creci || null,
        experiencia,
        observacoes: origemLinha,
        origem: 'Meta',
        campanhaNome: campanha.slice(0, 160),
        formId,
        formNome,
        etapa: RhEtapa.novo,
        historico: {
          create: {
            tenantId: params.tenantId,
            paraEtapa: RhEtapa.novo,
            motivo: `Entrada pela campanha ${campanha}`,
          },
        },
      },
      select: { id: true },
    });
    await this.createLink(created.id, params, formId, formNome, campanha);
    this.logger.log(
      `Candidato criado candidatoId=${created.id} leadgen_id=${params.leadgenId} tenantId=${params.tenantId}`,
    );
    return {
      candidatoId: created.id,
      created: true,
      reengaged: false,
      duplicate: false,
    };
  }

  private async findExisting(tenantId: string, mapped: MappedMetaLead) {
    const email = mapped.email?.trim().toLowerCase() ?? '';
    const phone = mapped.telefone?.trim() ?? '';
    const phoneDigits = digits(phone);
    const or: Prisma.RhCandidatoWhereInput[] = [];
    if (phone) or.push({ telefone: phone });
    if (email && !email.endsWith('@facebook.meta.local')) {
      or.push({ email });
    }
    if (phoneDigits.length >= 8) {
      or.push({ telefone: { contains: phoneDigits.slice(-8) } });
    }
    if (!or.length) return null;
    const rows = await this.prisma.rhCandidato.findMany({
      where: { tenantId, OR: or },
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true,
        telefone: true,
        email: true,
        etapa: true,
        observacoes: true,
        origem: true,
        formId: true,
        formNome: true,
        creci: true,
        experiencia: true,
      },
    });
    return (
      rows.find((row) => {
        if (phone && row.telefone === phone) return true;
        if (phoneDigits.length >= 8 && digits(row.telefone).endsWith(phoneDigits.slice(-8))) {
          return true;
        }
        if (email && row.email === email) return true;
        return false;
      }) ?? null
    );
  }

  private async createLink(
    candidatoId: string,
    params: {
      pageId: string;
      leadgenId: string;
      attribution: RhMetaAttribution | null;
    },
    formId: string | null,
    formNome: string,
    campanha: string,
  ) {
    try {
      await this.prisma.rhCandidatoMetaLink.create({
        data: {
          candidatoId,
          leadgenId: params.leadgenId,
          pageId: params.pageId,
          formId,
          formName: formNome || null,
          campaignId: params.attribution?.campaignId ?? null,
          campaignName: params.attribution?.campaignName ?? campanha,
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return;
      }
      throw error;
    }
  }
}
