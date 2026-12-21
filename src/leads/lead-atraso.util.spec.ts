import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FunilEtapaPapel } from '@prisma/client';
import {
  isEtapaAnalise,
  leadIsentoDeAtraso,
  slugsAPartirDeAnalise,
  slugsPapelAprovado,
} from './lead-atraso.util';

const etapas = [
  {
    slug: 'novo',
    label: 'Novo',
    papel: FunilEtapaPapel.inicial,
    sortOrder: 0,
  },
  {
    slug: 'pre-analise',
    label: 'Pré-análise',
    papel: null,
    sortOrder: 1,
  },
  {
    slug: 'em-analise',
    label: 'Em análise',
    papel: FunilEtapaPapel.analise,
    sortOrder: 2,
  },
  {
    slug: 'aprovado',
    label: 'Aprovado',
    papel: FunilEtapaPapel.aprovado,
    sortOrder: 3,
  },
  {
    slug: 'venda',
    label: 'Venda',
    papel: FunilEtapaPapel.venda,
    sortOrder: 4,
  },
];

describe('slugsAPartirDeAnalise', () => {
  it('inclui análise e as etapas seguintes', () => {
    assert.deepEqual(slugsAPartirDeAnalise(etapas), [
      'em-analise',
      'aprovado',
      'venda',
    ]);
  });

  it('pré-análise ainda não entra na faixa protegida', () => {
    assert.equal(isEtapaAnalise(etapas[1]!), false);
    assert.equal(slugsAPartirDeAnalise(etapas).includes('pre-analise'), false);
  });
});

describe('leadIsentoDeAtraso', () => {
  it('isenta etapa a partir de análise', () => {
    assert.equal(
      leadIsentoDeAtraso({
        stage: 'em-analise',
        quietSlugs: slugsAPartirDeAnalise(etapas),
      }),
      true,
    );
  });

  it('isenta lead aprovado na etapa inicial', () => {
    assert.equal(
      leadIsentoDeAtraso({
        stage: 'novo',
        quietSlugs: slugsAPartirDeAnalise(etapas),
        aprovado: true,
      }),
      true,
    );
  });

  it('isenta lead com lembrete agendado', () => {
    assert.equal(
      leadIsentoDeAtraso({
        stage: 'novo',
        quietSlugs: slugsAPartirDeAnalise(etapas),
        temAtividadeAgendada: true,
      }),
      true,
    );
  });

  it('lead parado na etapa inicial continua elegível a atraso', () => {
    assert.equal(
      leadIsentoDeAtraso({
        stage: 'novo',
        quietSlugs: slugsAPartirDeAnalise(etapas),
      }),
      false,
    );
  });
});

describe('slugsPapelAprovado', () => {
  it('reconhece a etapa aprovado', () => {
    assert.deepEqual(slugsPapelAprovado(etapas), ['aprovado']);
  });
});
