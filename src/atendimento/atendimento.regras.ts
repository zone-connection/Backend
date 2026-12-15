export type ItemChecklist = {
  id: string;
  modeloId: string;
  texto: string;
  obrigatorio: boolean;
  ordem: number;
};

export function checklistCompleto(
  itens: ItemChecklist[],
  marcados: Set<string>,
) {
  if (itens.length === 0) return false;
  const obrigatorios = itens.filter((item) => item.obrigatorio);
  const alvo = obrigatorios.length > 0 ? obrigatorios : itens;
  return alvo.every((item) => marcados.has(item.id));
}
