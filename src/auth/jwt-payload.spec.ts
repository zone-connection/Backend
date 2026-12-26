import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import jwt from 'jsonwebtoken';
import {
  PERMISSION_ACTIONS,
  PERMISSION_MODULES,
} from '../common/utils/user-permissions';

/** Limite prático de um cookie no Chrome/Firefox (nome + valor). */
const COOKIE_VALUE_LIMIT = 4096;

function jwtSize(payload: unknown): number {
  const header = Buffer.from(
    JSON.stringify({ alg: 'HS256', typ: 'JWT' }),
  ).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return header.length + 1 + body.length + 1 + 43;
}

function fullPermissions() {
  const modules: Record<string, boolean> = {};
  const actions: Record<string, boolean> = {};
  for (const item of PERMISSION_MODULES) {
    modules[item.key] = true;
    for (const verb of ['view', 'create', 'edit', 'delete'] as const) {
      actions[`${item.key}.${verb}`] = true;
    }
  }
  for (const item of PERMISSION_ACTIONS) {
    actions[item.key] = true;
  }
  return { modules, actions };
}

const identity = {
  sub: 'clxxxxxxxxxxxxxxxxxxxxxxxxx',
  email: 'corretor.exemplo@imobiliaria.com.br',
  role: 'corretor',
  name: 'João da Silva Corretor',
  tenantId: 'clxxxxxxxxxxxxxxxxxxxxxxxxx',
  iat: 1_766_330_000,
  exp: 1_766_330_900,
};

describe('JWT de sessão', () => {
  it('com o mapa completo de permissões estoura o cookie', () => {
    const size = jwtSize({
      ...identity,
      financeiroPerms: {
        view: true,
        create: true,
        edit: true,
        delete: true,
      },
      permissions: fullPermissions(),
    });
    assert.equal(size > COOKIE_VALUE_LIMIT, true);
  });

  it('só com identidade cabe no cookie mesmo com nome e e-mail longos', () => {
    const size = jwtSize({
      ...identity,
      email: 'corretor.muito.longo.para.teste.de.cookie@imobiliaria-exemplo.com.br',
      name: 'Maria Aparecida dos Santos Oliveira Corretora',
    });
    assert.equal(size < COOKIE_VALUE_LIMIT, true);
    assert.equal(size < 1024, true);
  });

  it('token antigo com permissões extras continua válido na assinatura', () => {
    const secret = 'teste-jwt-access-secret-com-32chars';
    const legacy = jwt.sign(
      {
        sub: identity.sub,
        email: identity.email,
        role: identity.role,
        name: identity.name,
        tenantId: identity.tenantId,
        permissions: fullPermissions(),
      },
      secret,
      { expiresIn: '15m' },
    );
    const decoded = jwt.verify(legacy, secret) as {
      sub: string;
      permissions?: unknown;
    };
    assert.equal(decoded.sub, identity.sub);
    assert.equal(typeof decoded.permissions, 'object');
  });
});
