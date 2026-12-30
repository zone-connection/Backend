/** Renda usada na comparação com o imóvel. Faixa vale pelo menor valor. */
export function rendaComparavelDoLead(
  renda: number | null | undefined,
  tags: string[] | null | undefined,
): number | null {
  const faixa = faixaDaTag(tags) ?? faixaColada(renda);
  if (faixa) return faixa.menor;
  if (renda != null && renda > 0) return renda;
  return null;
}

export function imovelCompativelPorRenda(
  rendaLead: number | null,
  rendaImovel: number | null | undefined,
): boolean {
  if (rendaLead == null || rendaImovel == null) return false;
  return rendaLead >= rendaImovel;
}

function faixaDaTag(tags: string[] | null | undefined) {
  const tag = (tags ?? []).find((item) => item.startsWith('Faixa de renda:'));
  if (!tag) return null;
  return faixaDeTexto(tag.slice('Faixa de renda:'.length));
}

function faixaColada(renda: number | null | undefined) {
  if (renda == null || renda < 1_000_000) return null;
  const digits = String(Math.trunc(renda));
  if (digits.length < 7 || digits.length > 12) return null;
  for (let corte = 3; corte <= digits.length - 3; corte += 1) {
    if (digits[corte] === '0') continue;
    const menor = Number(digits.slice(0, corte));
    const maior = Number(digits.slice(corte));
    if (menor < 500 || maior < 500 || menor > 200_000 || maior > 200_000) {
      continue;
    }
    if (menor > maior) continue;
    return { menor, maior };
  }
  return null;
}

function faixaDeTexto(raw: string) {
  const partes = raw.match(/\d{1,3}(?:\.\d{3})+|\d+/g) ?? [];
  if (partes.length < 2) return null;
  const menor = Number(partes[0]!.replace(/\./g, ''));
  const maior = Number(partes[1]!.replace(/\./g, ''));
  if (!Number.isFinite(menor) || !Number.isFinite(maior) || menor <= 0) {
    return null;
  }
  return { menor: Math.min(menor, maior), maior: Math.max(menor, maior) };
}
