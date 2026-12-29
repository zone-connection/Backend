import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Role } from '@prisma/client';
import { canViewLostLeads } from './tenant';
import type { AuthenticatedUser } from '../types/authenticated-user';

function user(
  role: Role,
  gerenteVerLeadsPerdidos?: boolean,
): AuthenticatedUser {
  return {
    id: 'u1',
    email: 'u@t.test',
    role,
    name: 'User',
    tenantId: 't1',
    tenantModules:
      gerenteVerLeadsPerdidos === undefined
        ? {}
        : { gerenteVerLeadsPerdidos },
  };
}

describe('canViewLostLeads', () => {
  it('libera admin e super_admin', () => {
    assert.equal(canViewLostLeads(user(Role.admin)), true);
    assert.equal(canViewLostLeads(user(Role.super_admin)), true);
  });

  it('libera gerente só com a preferência ligada', () => {
    assert.equal(canViewLostLeads(user(Role.gerente)), false);
    assert.equal(canViewLostLeads(user(Role.gerente, false)), false);
    assert.equal(canViewLostLeads(user(Role.gerente, true)), true);
  });

  it('não libera corretor', () => {
    assert.equal(canViewLostLeads(user(Role.corretor, true)), false);
  });
});
