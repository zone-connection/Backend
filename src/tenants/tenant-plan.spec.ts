import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { TenantPlano } from '@prisma/client';
import {
  modulesPresetForPlano,
  normalizeModulesForPlano,
} from './tenant-plan';

describe('módulos de operação no plano', () => {
  it('preset bronze liga comercial e deixa captação/usados/locação off', () => {
    const preset = modulesPresetForPlano(TenantPlano.bronze);
    assert.equal(preset.comercial, true);
    assert.equal(preset.documentacao, false);
    assert.equal(preset.vendas, true);
    assert.equal(preset.captacao, false);
    assert.equal(preset.imoveisUsados, false);
    assert.equal(preset.locacao, false);
    assert.equal(preset.parcerias, false);
  });

  it('tenant antigo sem as chaves novas não perde o comercial', () => {
    const next = normalizeModulesForPlano(TenantPlano.ouro, {
      dashboard: true,
      funil: true,
    });
    assert.equal(next.comercial, true);
    assert.equal(next.captacao, false);
  });

  it('não liga captação só porque o plano é ouro', () => {
    const next = normalizeModulesForPlano(TenantPlano.ouro, {
      captacao: false,
    });
    assert.equal(next.captacao, false);
  });

  it('preserva captação ativa ao normalizar', () => {
    const next = normalizeModulesForPlano(TenantPlano.prata, {
      captacao: true,
    });
    assert.equal(next.captacao, true);
    assert.equal(next.comercial, true);
  });

  it('preserva venda de usados ativa ao normalizar', () => {
    const next = normalizeModulesForPlano(TenantPlano.prata, {
      imoveisUsados: true,
    });
    assert.equal(next.imoveisUsados, true);
    assert.equal(next.locacao, false);
    assert.equal(next.parcerias, false);
  });

  it('preserva ocultar Clientes para os usuários, sem afetar o admin', () => {
    const next = normalizeModulesForPlano(TenantPlano.ouro, {
      hideClientesNav: true,
      captacao: true,
    });
    assert.equal(next.hideClientesNav, true);
    assert.equal(next.captacao, true);
  });

  it('preserva admin ver clientes do corretor ao normalizar', () => {
    const next = normalizeModulesForPlano(TenantPlano.ouro, {
      adminVerClientesCorretor: true,
    });
    assert.equal(next.adminVerClientesCorretor, true);
  });

  it('preserva gerentes ver leads gerais ao normalizar', () => {
    const next = normalizeModulesForPlano(TenantPlano.ouro, {
      gerenteVerLeadsGerais: true,
    });
    assert.equal(next.gerenteVerLeadsGerais, true);
  });

  it('preserva gerentes ver leads perdidos ao normalizar', () => {
    const next = normalizeModulesForPlano(TenantPlano.ouro, {
      gerenteVerLeadsPerdidos: true,
    });
    assert.equal(next.gerenteVerLeadsPerdidos, true);
  });

  it('preserva a ficha guiada na análise e deixa desligada se não foi escolhida', () => {
    const off = normalizeModulesForPlano(TenantPlano.ouro, {});
    assert.equal(off.fichaAnaliseGuiada, undefined);
    const on = normalizeModulesForPlano(TenantPlano.ouro, {
      fichaAnaliseGuiada: true,
    });
    assert.equal(on.fichaAnaliseGuiada, true);
  });

  it('deixa a base de leads frios desligada até o admin ativar', () => {
    const off = normalizeModulesForPlano(TenantPlano.ouro, {});
    assert.equal(off.leadsFrios, undefined);
    const on = normalizeModulesForPlano(TenantPlano.ouro, { leadsFrios: true });
    assert.equal(on.leadsFrios, true);
  });

  it('preserva a venda direta no funil e deixa desligada se não foi escolhida', () => {
    const off = normalizeModulesForPlano(TenantPlano.ouro, {});
    assert.equal(off.vendaDiretaFunil, undefined);
    const on = normalizeModulesForPlano(TenantPlano.ouro, {
      vendaDiretaFunil: true,
    });
    assert.equal(on.vendaDiretaFunil, true);
  });

  it('preserva corretores criam propostas ao normalizar', () => {
    const next = normalizeModulesForPlano(TenantPlano.ouro, {
      corretoresCriamPropostas: true,
    });
    assert.equal(next.corretoresCriamPropostas, true);
  });

  it('deixa o mural de chaves oculto até o opt-in e uma operação com chave', () => {
    const preset = modulesPresetForPlano(TenantPlano.ouro);
    assert.equal(preset.muralChaves, false);
    const legado = normalizeModulesForPlano(TenantPlano.ouro, {
      muralChaves: true,
    });
    assert.equal(legado.muralChaves, false);
    const semOperacao = normalizeModulesForPlano(TenantPlano.prata, {
      muralChavesOptIn: true,
    });
    assert.equal(semOperacao.muralChaves, false);
    const ativo = normalizeModulesForPlano(TenantPlano.prata, {
      muralChavesOptIn: true,
      captacao: true,
    });
    assert.equal(ativo.muralChaves, true);
    assert.equal(ativo.muralChavesOptIn, true);
  });
});
