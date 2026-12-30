import { AgendamentoTipo } from '@prisma/client';

const TIPO_LABEL: Record<AgendamentoTipo, string> = {
  visita: 'Visita',
  ligacao: 'Ligação',
  reuniao: 'Reunião',
  tarefa: 'Tarefa',
  outro: 'Outro',
  bloqueio: 'Bloqueio',
  retirada_chave: 'Retirada de chave',
};

const PREFIXOS = Object.values(TIPO_LABEL);

export function prefixoTituloTipo(tipo: AgendamentoTipo) {
  return `${TIPO_LABEL[tipo].toLocaleUpperCase('pt-BR')}: `;
}

export function tituloSemPrefixoTipo(titulo: string) {
  const texto = titulo.trim();
  const padrao = new RegExp(
    `^(${PREFIXOS.map((label) =>
      label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
    ).join('|')})\\s*:\\s*`,
    'i',
  );
  return texto.replace(padrao, '').trim();
}

export function tituloComPrefixoTipo(
  tipo: AgendamentoTipo,
  titulo: string,
) {
  return `${prefixoTituloTipo(tipo)}${tituloSemPrefixoTipo(titulo)}`;
}

/** Cores oficiais do Google Agenda, próximas das cores do CRM. */
export const GOOGLE_EVENT_COLOR: Record<AgendamentoTipo, string> = {
  visita: '9',
  ligacao: '10',
  reuniao: '3',
  tarefa: '6',
  outro: '7',
  bloqueio: '11',
  retirada_chave: '9',
};
