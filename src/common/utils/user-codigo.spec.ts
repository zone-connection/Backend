import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatUserCodigo, parseUserCodigo } from './user-codigo';

describe('código do usuário', () => {
  it('formata a sequência visível', () => {
    assert.equal(formatUserCodigo(1), 'USR01');
    assert.equal(formatUserCodigo(12), 'USR12');
    assert.equal(formatUserCodigo(100), 'USR100');
  });

  it('reconhece o código da planilha e ignora o nome', () => {
    assert.equal(parseUserCodigo(' usr01 '), 1);
    assert.equal(parseUserCodigo('USR100'), 100);
    assert.equal(parseUserCodigo('Victor Paulo Gusmão'), null);
  });
});
