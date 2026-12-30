type CodigoLookup = {
  construtora: {
    findMany: (args: {
      where: { tenantId: string };
      select: { codigo: true };
    }) => Promise<Array<{ codigo: string | null }>>;
  };
};

export async function nextConstrutoraCodigo(
  db: CodigoLookup,
  tenantId: string,
): Promise<string> {
  const rows = await db.construtora.findMany({
    where: { tenantId },
    select: { codigo: true },
  });
  const max = rows.reduce((highest, row) => {
    const sequence = parseConstrutoraCodigo(row.codigo ?? '');
    return sequence && sequence > highest ? sequence : highest;
  }, 0);
  return formatConstrutoraCodigo(max + 1);
}

export function formatConstrutoraCodigo(sequence: number): string {
  return `CST${String(sequence).padStart(2, '0')}`;
}

export function parseConstrutoraCodigo(value: string): number | null {
  const match = /^CST(\d+)$/i.exec(value.trim());
  if (!match) return null;
  const sequence = Number(match[1]);
  return Number.isInteger(sequence) && sequence > 0 ? sequence : null;
}
