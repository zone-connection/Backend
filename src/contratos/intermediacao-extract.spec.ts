import { extractIntermediacaoFields } from './intermediacao-extract';
import { isValidCnpj, isValidCpf } from './intermediacao-fields';
import assert from 'node:assert/strict';
import test from 'node:test';

test('extrai CPF e e-mail do contratante', () => {
  const text = `
CONTRATANTE(s)
Nome:  Gleison Silva / Lais Souza
CPF: 529.982.247-25 e 390.533.447-05
E-mail: gleison@email.com
Tel: (81) 98888-1234
CEP: 54762-000
PROPRIETÁRIO
Nome: Construtora Exemplo LTDA
CNPJ: 11.444.777/0001-61
CONTRATADA
New Palace Imoveis
CNPJ: 04.252.011/0001-10
CRECI: 12345-J
Empreendimento: Palacio das Flores
Unidade: 1101
Banco: Inter
PIX: 04.252.011/0001-10
`;
  const result = extractIntermediacaoFields(text);
  assert.ok(result.values.contratanteCpf?.includes('/'));
  assert.equal(result.values.contratanteEmail, 'gleison@email.com');
  assert.ok(isValidCpf('529.982.247-25'));
  assert.ok(isValidCnpj('11.444.777/0001-61'));
  assert.equal(result.values.empreendimento, 'Palacio das Flores');
  assert.equal(result.values.unidade, '1101');
});

test('mantém letras do RG novo e o número clássico', () => {
  const novo = extractIntermediacaoFields(`
CONTRATANTE
Nome: Ana Lima
RG: MG1234567 SDS/PE
CPF: 529.982.247-25
`);
  assert.equal(novo.values.contratanteRg, 'MG1234567');

  const classico = extractIntermediacaoFields(`
CONTRATANTE
Nome: Ana Lima
RG: nº 12.345.678-9 SDS-PE
CPF: 529.982.247-25
`);
  assert.equal(classico.values.contratanteRg, '12.345.678-9');
});
