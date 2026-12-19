import { Prisma } from '@prisma/client';
import type { LeadConjugeDto } from './dto/lead-conjuge.dto';

const TEXT_KEYS = [
  'nome',
  'telefone',
  'email',
  'cpf',
  'rg',
  'estadoCivil',
  'tipoRenda',
] as const;

function textOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

/** Normaliza o JSON do cônjuge antes de gravar. */
export function sanitizeConjuge(
  value: LeadConjugeDto | null | undefined,
): Prisma.InputJsonValue | typeof Prisma.DbNull {
  if (value == null) return Prisma.DbNull;
  const next: Record<string, string | number | null> = {};
  for (const key of TEXT_KEYS) {
    next[key] = textOrNull(value[key]);
  }
  next.renda =
    typeof value.renda === 'number' && Number.isFinite(value.renda)
      ? Math.round(value.renda)
      : null;
  return next;
}
