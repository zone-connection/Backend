/** Dígitos nacionais (DDD + número), ignora DDI 55. */
export function nationalPhoneDigits(value: string): string {
  let digits = value.replace(/\D/g, '');
  if (digits.startsWith('55') && digits.length >= 12) {
    digits = digits.slice(2);
  }
  return digits.slice(0, 11);
}

/** Chat ID do WhatsApp (E.164 sem +). Null se o número não for BR válido. */
export function toWhatsAppChatId(value: string): string | null {
  const national = nationalPhoneDigits(value);
  if (!/^\d{10,11}$/.test(national)) return null;
  return `55${national}`;
}

/** Celular antigo de 8 dígitos e o mesmo número com o 9. */
function canonicalMobile(value: string): string {
  const digits = nationalPhoneDigits(value);
  if (digits.length === 10) {
    return `${digits.slice(0, 2)}9${digits.slice(2)}`;
  }
  return digits;
}

export function phonesMatch(a: string, b: string): boolean {
  const left = canonicalMobile(a);
  const right = canonicalMobile(b);
  return left.length >= 10 && left === right;
}

/** Mesmo telefone, com ou sem máscara. Números curtos comparam só os dígitos. */
export function sameLeadPhone(a: string, b: string): boolean {
  if (phonesMatch(a, b)) return true;
  const left = nationalPhoneDigits(a);
  const right = nationalPhoneDigits(b);
  return left.length >= 8 && left === right;
}

/** (DD) 9XXXX-XXXX ou (DD) XXXX-XXXX. Null se não for número nacional. */
export function formatNationalPhone(value: string): string | null {
  const digits = nationalPhoneDigits(value);
  if (digits.length === 11) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
  }
  if (digits.length === 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  return null;
}

/** Trechos que aparecem no telefone gravado com ou sem máscara. */
export function phoneContainsNeedles(phone: string): string[] {
  const digits = nationalPhoneDigits(phone);
  if (digits.length < 8) return [];
  const last8 = digits.slice(-8);
  const needles = new Set<string>([
    last8,
    `${last8.slice(0, 4)}-${last8.slice(4)}`,
  ]);
  if (digits.length >= 9) {
    const last9 = digits.slice(-9);
    needles.add(last9);
    needles.add(`${last9.slice(0, 5)}-${last9.slice(5)}`);
  }
  return [...needles];
}
