import {
  AgendamentoStatus,
  AgendamentoTipo,
  AnaliseStatus,
  FunilEtapaPapel,
  Prisma,
} from '@prisma/client';

export type EtapaAtrasoInput = {
  slug: string;
  label: string;
  papel: FunilEtapaPapel | null;
  sortOrder: number;
};

function foldEtapaNome(value: string | null | undefined) {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

function nomeEtapa(etapa: Pick<EtapaAtrasoInput, 'label' | 'slug'>) {
  return `${foldEtapaNome(etapa.label)} ${foldEtapaNome(etapa.slug)}`;
}

/** Pré-análise fica antes da análise e ainda pode atrasar. */
export function isEtapaPreAnalise(
  etapa: Pick<EtapaAtrasoInput, 'label' | 'slug' | 'papel'>,
): boolean {
  return /pre[\s-]?analise/.test(nomeEtapa(etapa));
}

export function isEtapaAnalise(etapa: EtapaAtrasoInput): boolean {
  if (isEtapaPreAnalise(etapa)) return false;
  if (etapa.papel === FunilEtapaPapel.analise) return true;
  return /analise/.test(nomeEtapa(etapa));
}

export function isStatusAprovadoLead(
  status1: string | null | undefined,
  analiseStatus?: AnaliseStatus | string | null,
): boolean {
  if (analiseStatus === AnaliseStatus.aprovado || analiseStatus === 'aprovado') {
    return true;
  }
  const raw = (status1 ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  return raw.startsWith('aprov');
}

/**
 * Etapa de análise e todas as posteriores no funil.
 * Sem etapa de análise, cai no papel/nome de análise.
 */
export function slugsAPartirDeAnalise(
  etapas: readonly EtapaAtrasoInput[],
): string[] {
  const analises = etapas.filter(isEtapaAnalise);
  if (analises.length === 0) {
    return etapas
      .filter(
        (etapa) =>
          etapa.papel === FunilEtapaPapel.analise || isEtapaAnalise(etapa),
      )
      .map((etapa) => etapa.slug);
  }
  const inicio = Math.min(...analises.map((etapa) => etapa.sortOrder));
  return etapas
    .filter((etapa) => etapa.sortOrder >= inicio)
    .map((etapa) => etapa.slug);
}

export function slugsPapelAprovado(
  etapas: readonly EtapaAtrasoInput[],
): string[] {
  return etapas
    .filter((etapa) => {
      if (etapa.papel === FunilEtapaPapel.aprovado) return true;
      const nome = foldEtapaNome(etapa.label);
      const id = foldEtapaNome(etapa.slug);
      return nome.startsWith('aprov') || id.startsWith('aprov');
    })
    .map((etapa) => etapa.slug);
}

/** Qualquer compromisso ainda aberto no lead, mesmo com horário já passado. */
export function atividadeAgendadaWhere(): Prisma.AgendamentoWhereInput {
  return {
    status: AgendamentoStatus.agendado,
    tipo: { not: AgendamentoTipo.bloqueio },
  };
}

export function leadAprovadoWhere(): Prisma.LeadWhereInput {
  return {
    OR: [
      { analise: { is: { status: AnaliseStatus.aprovado } } },
      {
        documentacoes: {
          some: { status1: { startsWith: 'aprov', mode: 'insensitive' } },
        },
      },
    ],
  };
}

export function leadIsentoDeAtraso(input: {
  stage: string;
  quietSlugs: readonly string[];
  aprovado?: boolean;
  temAtividadeAgendada?: boolean;
}): boolean {
  if (input.quietSlugs.includes(input.stage)) return true;
  if (input.aprovado) return true;
  if (input.temAtividadeAgendada) return true;
  return false;
}

/** Fora do atraso: etapa a partir de análise, aprovado ou qualquer agendamento aberto. */
export function isentoDeAtrasoWhere(
  quietSlugs: readonly string[] | undefined,
  _now?: Date,
): Prisma.LeadWhereInput {
  const slugs = quietSlugs ?? [];
  const clauses: Prisma.LeadWhereInput[] = [
    leadAprovadoWhere(),
    { agendamentos: { some: atividadeAgendadaWhere() } },
  ];
  if (slugs.length > 0) {
    clauses.unshift({ stage: { in: [...slugs] } });
  }
  return { NOT: { OR: clauses } };
}
