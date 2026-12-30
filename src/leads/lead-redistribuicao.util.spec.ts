import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { leadImpedeRedistribuicao } from './lead-redistribuicao.util';

describe('leadImpedeRedistribuicao', () => {
  it('bloqueia etapa de venda', () => {
    assert.equal(
      leadImpedeRedistribuicao({
        stage: 'venda',
        vendaSlugs: ['venda'],
      }),
      true,
    );
  });

  it('bloqueia etapa de análise e as seguintes', () => {
    assert.equal(
      leadImpedeRedistribuicao({
        stage: 'analise',
        bloqueadosSlugs: ['analise', 'aprovado', 'venda'],
      }),
      true,
    );
  });

  it('libera lead fora da etapa de venda', () => {
    assert.equal(
      leadImpedeRedistribuicao({
        stage: 'novo',
        vendaSlugs: ['venda'],
      }),
      false,
    );
  });

  it('bloqueia lead com agendamento aberto', () => {
    assert.equal(
      leadImpedeRedistribuicao({
        stage: 'novo',
        vendaSlugs: ['venda'],
        temAgendamentoAberto: true,
      }),
      true,
    );
  });
});
