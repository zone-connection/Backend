import assert from 'node:assert/strict';
import test from 'node:test';
import { equipeDestinoRetrabalho } from './retrabalho-destino';

test('desligado devolve o lead ao pool geral', () => {
  assert.equal(
    equipeDestinoRetrabalho({
      voltaGerente: false,
      equipeId: 'eq-1',
      corretorEquipeId: 'eq-1',
    }),
    null,
  );
});

test('ligado mantém a equipe do lead', () => {
  assert.equal(
    equipeDestinoRetrabalho({
      voltaGerente: true,
      equipeId: 'eq-1',
      corretorEquipeId: 'eq-2',
    }),
    'eq-1',
  );
});

test('ligado usa a equipe do corretor quando o lead está sem equipe', () => {
  assert.equal(
    equipeDestinoRetrabalho({
      voltaGerente: true,
      equipeId: null,
      corretorEquipeId: 'eq-2',
    }),
    'eq-2',
  );
});

test('ligado cai na equipe gerenciada quando o corretor é o gerente', () => {
  assert.equal(
    equipeDestinoRetrabalho({
      voltaGerente: true,
      equipeId: null,
      corretorEquipeId: null,
      corretorEquipeGerenciadaId: 'eq-3',
    }),
    'eq-3',
  );
});
