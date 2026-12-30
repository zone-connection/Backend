import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  fatiaVgv,
  comissaoDesatualizadaPelosParticipantes,
  fatiasDaComissaoPelosParticipantes,
  papelTituloParticipante,
  percentuaisPadraoVgv,
  principaisDaParticipacao,
  somarFatiasPorPapel,
  validarParticipantesVenda,
  vgvCreditadoParaUsuarios,
} from './venda-participacao.util';

describe('validarParticipantesVenda', () => {
  it('aceita a mesma equipe com 100% para corretor e gerente', () => {
    assert.equal(
      validarParticipantesVenda([
        { userId: 'a', papel: 'corretor', percentualVgv: 100 },
        { userId: 'c', papel: 'gerente', percentualVgv: 100 },
      ]),
      null,
    );
  });

  it('aceita corretores e gerentes somando 100% quando há mais de uma parte', () => {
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

  it('bloqueia divisão na mesma equipe', () => {
    assert.equal(
      validarParticipantesVenda([
        { userId: 'a', papel: 'corretor', percentualVgv: 60 },
        { userId: 'b', papel: 'gerente', percentualVgv: 30 },
      ]),
      'Na mesma equipe, cada participante fica com 100% do VGV.',
    );
  });

  it('bloqueia soma diferente de 100% quando há mais de uma parte', () => {
    assert.equal(
      validarParticipantesVenda([
        { userId: 'a', papel: 'corretor', percentualVgv: 40 },
        { userId: 'b', papel: 'corretor', percentualVgv: 30 },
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

describe('percentuaisPadraoVgv', () => {
  it('mantém 100% quando corretor e gerente são a única equipe', () => {
    assert.deepEqual(
      percentuaisPadraoVgv([
        { papel: 'corretor' },
        { papel: 'gerente' },
      ]),
      [100, 100],
    );
  });

  it('divide o VGV entre as equipes', () => {
    assert.deepEqual(
      percentuaisPadraoVgv([
        { papel: 'corretor' },
        { papel: 'gerente' },
        { papel: 'corretor' },
        { papel: 'gerente' },
      ]),
      [25, 25, 25, 25],
    );
  });

  it('deixa 50% com o corretor e divide o restante entre os gerentes', () => {
    assert.deepEqual(
      percentuaisPadraoVgv([
        { papel: 'corretor' },
        { papel: 'gerente' },
        { papel: 'gerente' },
      ]),
      [50, 25, 25],
    );
  });
});

describe('vgvCreditadoParaUsuarios', () => {
  it('credita o VGV cheio para corretor e gerente da mesma equipe', () => {
    const doc = {
      vgv: 100000,
      corretorId: 'a',
      participantes: [
        { userId: 'a', papel: 'corretor', percentualVgv: 50 },
        { userId: 'c', papel: 'gerente', percentualVgv: 50 },
      ],
    };
    assert.equal(vgvCreditadoParaUsuarios(doc, ['a']), 100000);
    assert.equal(vgvCreditadoParaUsuarios(doc, ['c']), 100000);
    assert.equal(vgvCreditadoParaUsuarios(doc, ['a', 'c']), 100000);
  });
});

describe('fatiasDaComissaoPelosParticipantes', () => {
  it('divide a comissão de cada papel pelo peso do VGV', () => {
    assert.deepEqual(
      fatiasDaComissaoPelosParticipantes(
        [
          { userId: 'c1', papel: 'corretor', percentualVgv: 25 },
          { userId: 'c2', papel: 'corretor', percentualVgv: 25 },
          { userId: 'g1', papel: 'gerente', percentualVgv: 25 },
          { userId: 'g2', papel: 'gerente', percentualVgv: 25 },
        ],
        40,
        10,
      ),
      [
        { userId: 'c1', papel: 'corretor', percentual: 20 },
        { userId: 'c2', papel: 'corretor', percentual: 20 },
        { userId: 'g1', papel: 'gerente', percentual: 5 },
        { userId: 'g2', papel: 'gerente', percentual: 5 },
      ],
    );
  });

  it('marca a comissão como desatualizada quando entra outro gerente', () => {
    const participantes = [
      { userId: 'c1', papel: 'corretor' as const, percentualVgv: 50 },
      { userId: 'g1', papel: 'gerente' as const, percentualVgv: 25 },
      { userId: 'g2', papel: 'gerente' as const, percentualVgv: 25 },
    ];
    assert.equal(
      comissaoDesatualizadaPelosParticipantes(
        participantes,
        [
          { userId: 'c1', papel: 'corretor', percentual: 40 },
          { userId: 'g1', papel: 'gerente', percentual: 10 },
        ],
        40,
        10,
      ),
      true,
    );
    assert.equal(
      comissaoDesatualizadaPelosParticipantes(
        participantes,
        [
          { userId: 'c1', papel: 'corretor', percentual: 40 },
          { userId: 'g1', papel: 'gerente', percentual: 5 },
          { userId: 'g2', papel: 'gerente', percentual: 5 },
        ],
        40,
        10,
      ),
      false,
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
