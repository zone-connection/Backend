export const GOOGLE_PESSOAL_ID_PREFIX = 'google:';
export const CRM_GOOGLE_MARKER = 'Criado no CRM Zone Connection';

export type GoogleCalendarListedEvent = {
  id?: string;
  status?: string;
  summary?: string;
  description?: string;
  location?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
};

export type GooglePersonalEvent = {
  googleEventId: string;
  titulo: string;
  startsAt: Date;
  endsAt: Date | null;
  local: string | null;
  observacoes: string | null;
};

export function isGooglePessoalId(id: string) {
  return id.startsWith(GOOGLE_PESSOAL_ID_PREFIX);
}

export function googlePessoalEventId(id: string) {
  if (!isGooglePessoalId(id)) return null;
  const eventId = id.slice(GOOGLE_PESSOAL_ID_PREFIX.length).trim();
  return eventId || null;
}

export function isCrmGoogleCopy(
  event: GoogleCalendarListedEvent,
  mappedIds: Set<string>,
) {
  if (event.id && mappedIds.has(event.id)) return true;
  return Boolean(event.description?.includes(CRM_GOOGLE_MARKER));
}

function parseGoogleInstant(value?: { dateTime?: string; date?: string }) {
  if (value?.dateTime) {
    const date = new Date(value.dateTime);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (value?.date) {
    const date = new Date(`${value.date}T00:00:00-03:00`);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}

export function toGooglePersonalEvent(
  event: GoogleCalendarListedEvent,
  mappedIds: Set<string>,
): GooglePersonalEvent | null {
  if (!event.id || event.status === 'cancelled') return null;
  if (isCrmGoogleCopy(event, mappedIds)) return null;
  const startsAt = parseGoogleInstant(event.start);
  if (!startsAt) return null;
  const endsAt = parseGoogleInstant(event.end);
  const titulo = event.summary?.trim() || 'Sem título';
  const observacoes = event.description?.trim() || null;
  return {
    googleEventId: event.id,
    titulo,
    startsAt,
    endsAt,
    local: event.location?.trim() || null,
    observacoes,
  };
}
