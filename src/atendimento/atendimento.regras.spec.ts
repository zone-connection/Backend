import assert from 'node:assert/strict';
import test from 'node:test';
import { checklistCompleto } from './atendimento.regras';

test('checklist completo exige os itens obrigatórios e não cria lead', () => {
  const itens = [
    { id: 'a', modeloId: 'm', texto: 'Interesse', obrigatorio: true, ordem: 1 },
    { id: 'b', modeloId: 'm', texto: 'Renda', obrigatorio: true, ordem: 2 },
    { id: 'c', modeloId: 'm', texto: 'Extra', obrigatorio: false, ordem: 3 },
  ];
  assert.equal(checklistCompleto(itens, new Set(['a'])), false);
  assert.equal(checklistCompleto(itens, new Set(['a', 'b'])), true);
  assert.equal(checklistCompleto([], new Set()), false);
});
