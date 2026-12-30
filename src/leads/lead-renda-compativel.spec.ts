import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  imovelCompativelPorRenda,
  rendaComparavelDoLead,
} from './lead-renda-compativel';

describe('imóveis compatíveis pela renda', () => {
  it('usa a renda única do lead', () => {
    assert.equal(rendaComparavelDoLead(5000, []), 5000);
  });

  it('na faixa, compara pelo menor valor', () => {
    assert.equal(
      rendaComparavelDoLead(4700, ['Faixa de renda: R$ 2.850 a R$ 4.700']),
      2850,
    );
  });

  it('entra o imóvel quando a renda do lead é maior ou igual', () => {
    assert.equal(imovelCompativelPorRenda(5000, 5000), true);
    assert.equal(imovelCompativelPorRenda(5000, 4999), true);
    assert.equal(imovelCompativelPorRenda(5000, 5001), false);
    assert.equal(imovelCompativelPorRenda(null, 3000), false);
    assert.equal(imovelCompativelPorRenda(5000, null), false);
  });
});
