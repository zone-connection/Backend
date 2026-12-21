import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Role, UserStatus } from '@prisma/client';
import { JwtStrategy, type JwtPayload } from './strategies/jwt.strategy';

const storedPermissions = {
  modules: { leads: true, vendas: true, usuarios: true },
  actions: { 'leads.viewOthers': true, 'vendas.importar': true },
};

function makeStrategy(row: Record<string, unknown> | null) {
  const prisma = {
    user: {
      findUnique: async () => row,
    },
  };
  const config = {
    get: (key: string) =>
      key === 'JWT_ACCESS_SECRET' ? 'a'.repeat(32) : undefined,
  };
  return new JwtStrategy(
    config as unknown as ConfigService,
    prisma as never,
  );
}

const activeCorretor = {
  id: 'user-1',
  email: 'corretor@imob.com',
  role: Role.corretor,
  name: 'Marina Alves',
  tenantId: 'tenant-1',
  status: UserStatus.ativo,
  financeiroCanView: true,
  financeiroCanCreate: false,
  financeiroCanEdit: false,
  financeiroCanDelete: false,
  permissions: storedPermissions,
  totpEnabledAt: null,
  tenant: { plano: 'ouro', modules: null, status: UserStatus.ativo },
};

const identityToken: JwtPayload = {
  sub: 'user-1',
  email: 'corretor@imob.com',
  role: Role.corretor,
  name: 'Marina Alves',
  tenantId: 'tenant-1',
};

describe('JwtStrategy permissões', () => {
  it('mantém as permissões salvas mesmo com token só de identidade', async () => {
    const strategy = makeStrategy(activeCorretor);
    const user = await strategy.validate(identityToken);

    assert.equal(user.permissions?.modules.leads, true);
    assert.equal(user.permissions?.modules.vendas, true);
    assert.equal(user.permissions?.modules.usuarios, true);
    assert.equal(user.permissions?.actions['leads.viewOthers'], true);
    assert.equal(user.permissions?.actions['vendas.importar'], true);
    assert.equal(user.financeiroPerms?.view, true);
    assert.equal(user.financeiroPerms?.create, false);
    assert.equal(user.role, Role.corretor);
  });

  it('ignora permissões antigas gravadas no token e usa o banco', async () => {
    const strategy = makeStrategy(activeCorretor);
    const user = await strategy.validate({
      ...identityToken,
      permissions: { modules: { leads: false }, actions: {} },
    } as JwtPayload);

    assert.equal(user.permissions?.modules.leads, true);
    assert.equal(user.permissions?.modules.vendas, true);
    assert.equal(user.permissions?.actions['vendas.importar'], true);
  });

  it('recusa sessão de usuário inativo', async () => {
    const strategy = makeStrategy({
      ...activeCorretor,
      status: UserStatus.inativo,
    });
    await assert.rejects(
      () => strategy.validate(identityToken),
      UnauthorizedException,
    );
  });
});
