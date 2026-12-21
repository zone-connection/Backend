import { Prisma } from '@prisma/client';

export const LEAD_VENDA_OU_VGV_MESSAGE =
  'Lead a partir da etapa de análise não pode ser redistribuído.';

/** Análise em diante e venda ficam com o corretor. A ficha sozinha não entra nessa conta. */
export function leadImpedeRedistribuicao(input: {
  stage: string;
  vendaSlugs?: readonly string[];
  bloqueadosSlugs?: readonly string[];
}): boolean {
  const blocked = input.bloqueadosSlugs ?? input.vendaSlugs ?? [];
  return blocked.includes(input.stage);
}

/** Exclui quem já está na etapa de análise ou depois, e a etapa de venda. */
export function excludeVendaOuVgvWhere(
  vendaSlugs: readonly string[],
): Prisma.LeadWhereInput {
  if (vendaSlugs.length === 0) return {};
  return { NOT: { stage: { in: [...vendaSlugs] } } };
}
