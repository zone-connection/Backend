export const INTERACTION_TYPES = [
  'primeiro_contato',
  'whatsapp',
  'ligacao',
  'reuniao',
  'demonstracao',
  'envio_proposta',
  'retorno',
  'etapa',
  'atividade',
  'objecao',
  'cadastro',
  'outra',
] as const;

export type InteractionType = (typeof INTERACTION_TYPES)[number];

export const DEFAULT_STAGES = [
  { slug: 'nao-contatado', nome: 'Não contatado', ordem: 1, cor: '#64748B', kind: 'aberto' as const },
  { slug: 'primeiro-contato', nome: 'Primeiro contato', ordem: 2, cor: '#079ED4', kind: 'aberto' as const },
  { slug: 'em-negociacao', nome: 'Em negociação', ordem: 3, cor: '#0EA5E9', kind: 'aberto' as const },
  { slug: 'demonstracao-agendada', nome: 'Demonstração agendada', ordem: 4, cor: '#8B5CF6', kind: 'aberto' as const },
  { slug: 'demonstracao-realizada', nome: 'Demonstração realizada', ordem: 5, cor: '#6366F1', kind: 'aberto' as const },
  { slug: 'proposta-enviada', nome: 'Proposta enviada', ordem: 6, cor: '#F59E0B', kind: 'aberto' as const },
  { slug: 'cliente-convertido', nome: 'Cliente convertido', ordem: 7, cor: '#10B981', kind: 'convertido' as const },
  { slug: 'perdido', nome: 'Perdido', ordem: 8, cor: '#EF4444', kind: 'perdido' as const },
];

export const DEFAULT_SOURCES = [
  'Instagram',
  'Google',
  'Indicação',
  'Prospecção ativa',
  'Eventos',
  'Parceiros',
  'Site da Zone Connection',
  'Outros',
];

export const DEFAULT_LOSS_REASONS = [
  'Já utiliza outro CRM',
  'Não possui orçamento',
  'Não demonstrou interesse',
  'Não respondeu aos contatos',
  'Adiou a decisão',
  'Escolheu um concorrente',
  'Outro motivo',
];

export const DEFAULT_ACTIVITY_TYPES = [
  'Ligação',
  'WhatsApp',
  'Reunião',
  'Demonstração',
  'Envio de proposta',
  'Follow-up',
  'Outros',
];

export const DEFAULT_OBJECTION_TYPES = [
  'Já utilizamos outro CRM',
  'O sistema está caro',
  'Precisamos conversar com os sócios',
  'Nossa equipe não gosta de mudar de sistema',
  'Não temos interesse no momento',
];

export function normalizeName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function digitsOnly(value: string | null | undefined): string {
  return (value ?? '').replace(/\D/g, '');
}

export function slugify(value: string): string {
  const slug = normalizeName(value).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return slug || 'item';
}

export function pageParams(page?: number, pageSize?: number) {
  const safePage = Math.max(1, Number(page) || 1);
  const safeSize = Math.min(100, Math.max(1, Number(pageSize) || 20));
  return { page: safePage, pageSize: safeSize, skip: (safePage - 1) * safeSize };
}

export function monthBounds(periodo: string): { de: Date; ate: Date } {
  const match = /^(\d{4})-(\d{2})$/.exec(periodo);
  if (!match) {
    const now = new Date();
    return monthBounds(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const de = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0));
  const ate = new Date(Date.UTC(year, month, 1, 0, 0, 0));
  return { de, ate };
}

export function rangeBounds(de?: string, ate?: string): { de: Date; ate: Date } {
  if (de && ate) {
    const start = new Date(`${de}T00:00:00.000Z`);
    const end = new Date(`${ate}T23:59:59.999Z`);
    if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime())) {
      return { de: start, ate: end };
    }
  }
  const now = new Date();
  const periodo = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const bounds = monthBounds(periodo);
  return { de: bounds.de, ate: new Date(bounds.ate.getTime() - 1) };
}

export function requiresNextAction(kind: string, slug: string): boolean {
  return kind === 'aberto' && slug !== 'nao-contatado';
}

export function activityMoment(data: Date, horario: string): Date {
  const day = data.toISOString().slice(0, 10);
  const time = /^\d{2}:\d{2}$/.test(horario) ? horario : '23:59';
  return new Date(`${day}T${time}:00`);
}

export function isActivityOverdue(
  status: string,
  data: Date,
  horario: string,
  now = new Date(),
): boolean {
  if (status !== 'pendente') return false;
  return activityMoment(data, horario).getTime() < now.getTime();
}

export function isActivityToday(status: string, data: Date, now = new Date()): boolean {
  if (status !== 'pendente') return false;
  return data.toISOString().slice(0, 10) === now.toISOString().slice(0, 10);
}
