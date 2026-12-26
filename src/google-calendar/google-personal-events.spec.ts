import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  isCrmGoogleCopy,
  toGooglePersonalEvent,
} from './google-personal-events';

describe('eventos pessoais do Google', () => {
  it('ignora a copia criada pelo CRM', () => {
    const mapped = new Set(['abc']);
    assert.equal(
      isCrmGoogleCopy({ id: 'abc', summary: 'TAREFA: Ligar' }, mapped),
      true,
    );
    assert.equal(
      isCrmGoogleCopy(
        {
          id: 'xyz',
          description: 'Contato: Ana\nCriado no CRM Zone Connection',
        },
        mapped,
      ),
      true,
    );
    assert.equal(
      toGooglePersonalEvent(
        {
          id: 'pessoal',
          summary: 'Dentista',
          start: { dateTime: '2026-12-21T14:00:00-03:00' },
          end: { dateTime: '2026-12-21T15:00:00-03:00' },
        },
        mapped,
      )?.titulo,
      'Dentista',
    );
  });

  it('nao transforma evento do CRM em compromisso pessoal', () => {
    assert.equal(
      toGooglePersonalEvent(
        {
          id: 'crm-1',
          summary: 'REUNIÃO: Time',
          description: 'Criado no CRM Zone Connection',
          start: { dateTime: '2026-12-21T10:00:00-03:00' },
        },
        new Set(),
      ),
      null,
    );
  });
});
