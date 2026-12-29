import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  fatiaVgv,
  papelTituloParticipante,
  principaisDaParticipacao,
  somarFatiasPorPapel,
  validarParticipantesVenda,
} from './venda-participacao.util';

describe('validarParticipantesVenda', () => {
  it('aceita corretores e gerentes somando 100%', () => {
    assert.equal(
      validarParticipantesVenda([
        { userId: 'a', papel: 'corretor', percentualVgv: 40 },
        { userId: 'b', papel: 'corretor', percentualVgv: 30 },
        { userId: 'c', papel: 'gerente', percentualVgv: 20 },
        { userId: 'd', papel: 'gerente', percentualVgv: 10 },
      ]),
      null,
    );
  });

  it('bloqueia soma diferente de 100%', () => {
    assert.equal(
      validarParticipantesVenda([
        { userId: 'a', papel: 'corretor', percentualVgv: 60 },
        { userId: 'b', papel: 'gerente', percentualVgv: 30 },
      ]),
      'Os percentuais de VGV devem somar 100%.',
    );
  });

  it('bloqueia a mesma pessoa duas vezes', () => {
    assert.equal(
      validarParticipantesVenda([
        { userId: 'a', papel: 'corretor', percentualVgv: 50 },
        { userId: 'a', papel: 'gerente', percentualVgv: 50 },
      ]),
      'A mesma pessoa não pode entrar duas vezes na venda.',
    );
  });
});

describe('principaisDaParticipacao', () => {
  it('escolhe o corretor e o gerente com maior fatia', () => {
    assert.deepEqual(
      principaisDaParticipacao([
        { userId: 'a', papel: 'corretor', percentualVgv: 20 },
        { userId: 'b', papel: 'corretor', percentualVgv: 50 },
        { userId: 'c', papel: 'gerente', percentualVgv: 30 },
      ]),
      { corretorId: 'b', gerenteId: 'c' },
    );
  });
});

describe('fatiaVgv', () => {
  it('calcula a parte do VGV', () => {
    assert.equal(fatiaVgv(100000, 40), 40000);
  });
});

describe('somarFatiasPorPapel', () => {
  it('soma o percentual de cada papel', () => {
    assert.deepEqual(
      somarFatiasPorPapel([
        { userId: 'a', papel: 'corretor', percentual: 25 },
        { userId: 'b', papel: 'corretor', percentual: 15 },
        { userId: 'c', papel: 'gerente', percentual: 10 },
      ]),
      { percentualCorretor: 40, percentualGerente: 10 },
    );
  });
});

describe('papelTituloParticipante', () => {
  it('mantém o papel simples no principal e distingue os demais', () => {
    assert.equal(papelTituloParticipante('corretor', 'a', 'a'), 'corretor');
    assert.equal(papelTituloParticipante('corretor', 'b', 'a'), 'corretor:b');
  });
});
