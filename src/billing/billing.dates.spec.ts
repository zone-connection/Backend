import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { addMonthsOnAnchor, competenceOf, parseBillingDate } from './billing.dates';

describe('datas do billing', () => {
  it('monta a competência no calendário de Brasília', () => {
    const due = parseBillingDate('2026-03-10');
    assert.equal(competenceOf(due), '2026-03');
  });

  it('avança um mês no dia âncora, inclusive em fevereiro', () => {
    const next = addMonthsOnAnchor(parseBillingDate('2026-01-28'), 28, 1);
    assert.equal(competenceOf(next), '2026-02');
    assert.equal(next.toISOString().slice(0, 10), '2026-02-28');
  });
});
