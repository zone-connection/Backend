/** Valor por m² = valor do imóvel ÷ metragem. Duas casas, sem metragem zero ou negativa. */
export function calcularValorM2(
  valor: number | null | undefined,
  metragem: number | null | undefined,
): number | null {
  if (valor == null || metragem == null) return null;
  if (!Number.isFinite(valor) || !Number.isFinite(metragem)) return null;
  if (metragem <= 0) return null;
  return Math.round((valor / metragem) * 100) / 100;
}

export function metragemDoImovel(
  area: number | null | undefined,
  areaConstruida?: number | null,
): number | null {
  if (area != null && Number.isFinite(area) && area > 0) return area;
  if (
    areaConstruida != null &&
    Number.isFinite(areaConstruida) &&
    areaConstruida > 0
  ) {
    return areaConstruida;
  }
  return null;
}
