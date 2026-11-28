const BRASIL_UTC_OFFSET_MS = 3 * 60 * 60 * 1000;

export function parseBillingDate(iso: string): Date {
  const [year, month, day] = iso.slice(0, 10).split('-').map(Number);
  if (!year || !month || !day) {
    throw new Error('Data inválida.');
  }
  return new Date(Date.UTC(year, month - 1, day, 12, 0, 0, 0));
}

export function competenceOf(date: Date): string {
  const brasil = new Date(date.getTime() - BRASIL_UTC_OFFSET_MS);
  const year = brasil.getUTCFullYear();
  const month = String(brasil.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export function addMonthsOnAnchor(date: Date, anchorDay: number, months: number): Date {
  const brasil = new Date(date.getTime() - BRASIL_UTC_OFFSET_MS);
  const base = new Date(Date.UTC(brasil.getUTCFullYear(), brasil.getUTCMonth() + months, 1));
  const year = base.getUTCFullYear();
  const month = base.getUTCMonth();
  return new Date(Date.UTC(year, month, anchorDay, 12, 0, 0, 0));
}
