import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AgendamentoTipo } from '@prisma/client';
import {
  tituloComPrefixoTipo,
  tituloSemPrefixoTipo,
} from './agendamento-titulo';

describe('tituloComPrefixoTipo', () => {
  it('coloca o tipo em caixa alta antes do texto', () => {
    assert.equal(
      tituloComPrefixoTipo(AgendamentoTipo.tarefa, 'Dar o caneco'),
      'TAREFA: Dar o caneco',
    );
    assert.equal(
      tituloComPrefixoTipo(AgendamentoTipo.reuniao, 'Gay DMS'),
      'REUNIÃO: Gay DMS',
    );
  });

  it('troca o prefixo quando o tipo muda', () => {
    assert.equal(
      tituloComPrefixoTipo(AgendamentoTipo.visita, 'REUNIÃO: Gay DMS'),
      'VISITA: Gay DMS',
    );
  });

  it('não duplica o prefixo', () => {
    assert.equal(
      tituloSemPrefixoTipo('TAREFA: Dar o caneco'),
      'Dar o caneco',
    );
    assert.equal(
      tituloComPrefixoTipo(AgendamentoTipo.tarefa, 'TAREFA: Dar o caneco'),
      'TAREFA: Dar o caneco',
    );
  });
});
