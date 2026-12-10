type CodigoLookup = {
  user: {
    findMany: (args: {
      where: { tenantId: string | null };
      select: { codigo: true };
    }) => Promise<Array<{ codigo: string | null }>>;
  };
};

/** Próximo código livre da imobiliária. O usuário não escolhe nem apaga. */
export async function nextUserCodigo(
  db: CodigoLookup,
  tenantId: string | null,
): Promise<string> {
  const rows = await db.user.findMany({
    where: { tenantId },
    select: { codigo: true },
  });
  const max = rows.reduce((highest, row) => {
    const sequence = parseUserCodigo(row.codigo ?? '');
    return sequence && sequence > highest ? sequence : highest;
  }, 0);
  return formatUserCodigo(max + 1);
}

/** Código visível do usuário. USR01, USR02, USR100. */
export function formatUserCodigo(sequence: number): string {
  return `USR${String(sequence).padStart(2, '0')}`;
}

/** Número do código, ou null se o texto não for um identificador USR. */
export function parseUserCodigo(value: string): number | null {
  const match = /^USR(\d+)$/i.exec(value.trim());
  if (!match) return null;
  const sequence = Number(match[1]);
  return Number.isInteger(sequence) && sequence > 0 ? sequence : null;
}
