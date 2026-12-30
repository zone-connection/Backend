import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mapMetaLeadFields } from './meta-lead-fields';

describe('mapMetaLeadFields', () => {
  it('mapeia campos padrão da Meta', () => {
    const mapped = mapMetaLeadFields([
      { name: 'full_name', values: ['Denis Santos'] },
      { name: 'email', values: ['denis@imobiliaria.com'] },
      { name: 'phone_number', values: ['+55 14 99651-6819'] },
    ]);
    assert.equal(mapped.nome, 'Denis Santos');
    assert.equal(mapped.email, 'denis@imobiliaria.com');
    assert.equal(mapped.telefone, '(14) 99651-6819');
  });

  it('lê WhatsApp e e-mail com rótulo customizado do Instant Form', () => {
    const mapped = mapMetaLeadFields([
      { name: 'full_name', values: ['Denis Santos'] },
      { name: 'Qual seu WhatsApp?', values: ['14996516819'] },
      { name: 'E-mail para contato', values: ['denis@casa.com'] },
      { name: 'Renda mensal', values: ['R$ 15.000'] },
    ]);
    assert.equal(mapped.telefone, '(14) 99651-6819');
    assert.equal(mapped.email, 'denis@casa.com');
    assert.equal(mapped.renda, 15000);
    assert.equal(mapped.rendaFaixa, null);
  });

  it('mantém faixa de renda do formulário sem juntar os dois valores', () => {
    const mapped = mapMetaLeadFields([
      { name: 'full_name', values: ['Maria'] },
      { name: 'Qual sua renda?', values: ['R$ 2.850 a R$ 4.700'] },
    ]);
    assert.equal(mapped.renda, null);
    assert.equal(mapped.rendaFaixa, 'R$ 2.850 a R$ 4.700');
    assert.equal(mapped.extraTags.includes('Faixa de renda: R$ 2.850 a R$ 4.700'), true);
  });

  it('formata faixa da Meta quando os espaços vieram como underline', () => {
    const mapped = mapMetaLeadFields([
      { name: 'full_name', values: ['Kamila'] },
      { name: 'Qual sua renda?', values: ['R$ 2.850_à_4.700'] },
    ]);
    assert.equal(mapped.rendaFaixa, 'R$ 2.850 a R$ 4.700');
  });

  it('guarda celular sem DDD em vez de virar 000000000', () => {
    const mapped = mapMetaLeadFields([
      { name: 'full_name', values: ['João'] },
      { name: 'phone_number', values: ['992215812'] },
    ]);
    assert.equal(mapped.telefone, '99221-5812');
  });

  it('descobre telefone e e-mail pelo valor se o nome do campo for livre', () => {
    const mapped = mapMetaLeadFields([
      { name: 'full_name', values: ['Ana'] },
      { name: 'pergunta_3', values: ['ana@ex.com'] },
      { name: 'pergunta_4', values: ['(11) 98888-7777'] },
    ]);
    assert.equal(mapped.email, 'ana@ex.com');
    assert.equal(mapped.telefone, '(11) 98888-7777');
  });

  it('mapeia cadastro completo e ignora corretor/equipe', () => {
    const mapped = mapMetaLeadFields([
      { name: 'full_name', values: ['Paulo Carvalho'] },
      { name: 'Cidade', values: ['Vitória'] },
      { name: 'Bairro', values: ['Centro'] },
      { name: 'CPF', values: ['123.456.789-01'] },
      { name: 'Estado civil', values: ['Casado'] },
      { name: 'Tipo de renda', values: ['CLT'] },
      { name: 'Renda mensal', values: ['R$ 8.000'] },
      { name: 'Orçamento', values: ['450.000'] },
      { name: 'Empreendimento', values: ['Metrocasa Clube Vila das Belezas'] },
      { name: 'Corretor', values: ['João'] },
      { name: 'Equipe', values: ['Vendas 1'] },
    ]);
    assert.equal(mapped.cidade, 'Vitória');
    assert.equal(mapped.bairro, 'Centro');
    assert.equal(mapped.cpf, '123.456.789-01');
    assert.equal(mapped.estadoCivil, 'Casado');
    assert.equal(mapped.tipoRenda, 'CLT');
    assert.equal(mapped.renda, 8000);
    assert.equal(mapped.orcamentoMax, 450000);
    assert.equal(mapped.empreendimentoNome, 'Metrocasa Clube Vila das Belezas');
    assert.equal(mapped.extraTags.some((t) => /corretor|equipe/i.test(t)), false);
  });

  it('lê tipo de renda mesmo quando a pergunta não é o rótulo exato', () => {
    const mapped = mapMetaLeadFields([
      { name: 'full_name', values: ['Patrícia'] },
      { name: 'Qual o tipo da sua renda?', values: ['assalariado'] },
      { name: 'Renda mensal', values: ['R$ 22.000'] },
    ]);
    assert.equal(mapped.tipoRenda, 'CLT');
    assert.equal(mapped.renda, 22000);
  });

  it('regime de trabalho entra como tipo de renda', () => {
    const mapped = mapMetaLeadFields([
      { name: 'Regime de trabalho', values: ['Autônomo'] },
    ]);
    assert.equal(mapped.tipoRenda, 'Autônomo');
    assert.equal(mapped.renda, null);
  });
});
