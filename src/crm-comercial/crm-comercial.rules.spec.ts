import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  digitsOnly,
  isActivityOverdue,
  normalizeName,
  requiresNextAction,
} from './crm-comercial.rules';

describe('crm-comercial rules', () => {
  it('normaliza nome para impedir cadastro duplicado', () => {
    assert.equal(normalizeName('  Imobiliária  Aurora '), 'imobiliaria aurora');
  });

  it('guarda só os dígitos do CNPJ', () => {
    assert.equal(digitsOnly('12.345.678/0001-90'), '12345678000190');
  });

  it('exige próxima ação fora de Não contatado', () => {
    assert.equal(requiresNextAction('aberto', 'nao-contatado'), false);
    assert.equal(requiresNextAction('aberto', 'primeiro-contato'), true);
    assert.equal(requiresNextAction('convertido', 'cliente-convertido'), false);
    assert.equal(requiresNextAction('perdido', 'perdido'), false);
  });

  it('marca atividade pendente atrasada', () => {
    const now = new Date('2026-12-19T15:00:00');
    assert.equal(
      isActivityOverdue('pendente', new Date('2026-12-18T00:00:00.000Z'), '10:00', now),
      true,
    );
    assert.equal(
      isActivityOverdue('concluida', new Date('2026-12-18T00:00:00.000Z'), '10:00', now),
      false,
    );
  });
});
