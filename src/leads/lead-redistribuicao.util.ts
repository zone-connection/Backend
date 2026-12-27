import { Prisma } from '@prisma/client';
import { atividadeAgendadaWhere } from './lead-atraso.util';

export const LEAD_VENDA_OU_VGV_MESSAGE =
  'Lead com agendamento aberto ou a partir da etapa de análise não pode ser redistribuído.';

/** Análise em diante, venda e agendamento aberto ficam com o corretor. */
export function leadImpedeRedistribuicao(input: {
  stage: string;
  vendaSlugs?: readonly string[];
  bloqueadosSlugs?: readonly string[];
  temAgendamentoAberto?: boolean;
}): boolean {
  if (input.temAgendamentoAberto) return true;
  const blocked = input.bloqueadosSlugs ?? input.vendaSlugs ?? [];
  return blocked.includes(input.stage);
}

/** Exclui análise em diante, venda e lead com agendamento ainda aberto. */
export function excludeVendaOuVgvWhere(
  vendaSlugs: readonly string[],
): Prisma.LeadWhereInput {
  const clauses: Prisma.LeadWhereInput[] = [
    { agendamentos: { some: atividadeAgendadaWhere() } },
  ];
  if (vendaSlugs.length > 0) {
    clauses.unshift({ stage: { in: [...vendaSlugs] } });
  }
  return { NOT: { OR: clauses } };
}
