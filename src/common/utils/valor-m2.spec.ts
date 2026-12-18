import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { calcularValorM2, metragemDoImovel } from './valor-m2';

describe('calcularValorM2', () => {
  it('divide o valor pela metragem com duas casas', () => {
    assert.equal(calcularValorM2(300000, 60), 5000);
    assert.equal(calcularValorM2(300000, 70), 4285.71);
  });

  it('fica vazio sem valor, sem metragem ou com metragem inválida', () => {
    assert.equal(calcularValorM2(null, 60), null);
    assert.equal(calcularValorM2(300000, null), null);
    assert.equal(calcularValorM2(300000, 0), null);
    assert.equal(calcularValorM2(300000, -10), null);
  });
});

describe('metragemDoImovel', () => {
  it('usa a área e, se faltar, a área construída', () => {
    assert.equal(metragemDoImovel(60, 80), 60);
    assert.equal(metragemDoImovel(null, 80), 80);
    assert.equal(metragemDoImovel(0, 80), 80);
    assert.equal(metragemDoImovel(null, null), null);
  });
});
