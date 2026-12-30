/** Pool geral quando a opção está desligada; senão a equipe do lead ou do corretor. */
export function equipeDestinoRetrabalho(opts: {
  voltaGerente: boolean;
  equipeId: string | null;
  corretorEquipeId?: string | null;
  corretorEquipeGerenciadaId?: string | null;
}): string | null {
  if (!opts.voltaGerente) return null;
  return (
    opts.equipeId ??
    opts.corretorEquipeId ??
    opts.corretorEquipeGerenciadaId ??
    null
  );
}
