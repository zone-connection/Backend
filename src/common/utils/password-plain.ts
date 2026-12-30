import { Transform } from 'class-transformer';

/**
 * A ValidationPipe global usa enableImplicitConversion. Sem isto, uma senha
 * só com dígitos (ou notação científica) vira Number e o hash grava outro
 * valor — o login com o texto digitado falha com "Credenciais inválidas".
 */
export function TrimPassword() {
  return Transform(({ value }) => {
    if (value === undefined || value === null) return undefined;
    const text = typeof value === 'string' ? value : String(value);
    const trimmed = text.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  });
}

export function normalizePasswordPlain(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}
