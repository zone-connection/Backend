import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  montarParcelasRecebimento,
  percentuaisIguaisParcelas,
  validarParcelasRecebimento,
  valoresDasParcelas,
} from './comissao-parcelas.util';

describe('parcelas de recebimento da comissão', () => {
  it('calcula 60% e 40% sobre a comissão total', () => {
    assert.deepEqual(valoresDasParcelas(20000, [60, 40]), [12000, 8000]);
    assert.deepEqual(montarParcelasRecebimento(20000, [60, 40]), [
      { numero: 1, percentual: 60, valor: 12000 },
      { numero: 2, percentual: 40, valor: 8000 },
    ]);
  });

  it('joga o centavo residual na última parcela', () => {
    assert.deepEqual(valoresDasParcelas(100, [33.33, 33.33, 33.34]), [
      33.33, 33.33, 33.34,
    ]);
    assert.deepEqual(percentuaisIguaisParcelas(3), [33.33, 33.33, 33.34]);
  });

  it('trata uma parcela como 100% do recebimento', () => {
    assert.deepEqual(validarParcelasRecebimento(1, [{ percentual: 40 }]), {
      ok: true,
      percentuais: [100],
    });
  });

  it('recusa soma diferente de 100% e parcela incompleta', () => {
    assert.equal(
      validarParcelasRecebimento(2, [
        { percentual: 60 },
        { percentual: 30 },
      ]).ok,
      false,
    );
    assert.equal(validarParcelasRecebimento(2, [{ percentual: 100 }]).ok, false);
    assert.equal(
      validarParcelasRecebimento(2, [
        { percentual: 60 },
        { percentual: 40 },
      ]).ok,
      true,
    );
  });
});
