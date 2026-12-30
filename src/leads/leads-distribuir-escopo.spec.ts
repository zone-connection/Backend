import assert from 'node:assert/strict';
import test from 'node:test';
import { BadRequestException } from '@nestjs/common';
import { Role, UserStatus } from '@prisma/client';
import { LeadsService } from './leads.service';
import type { AuthenticatedUser } from '../common/types/authenticated-user';

const gerente: AuthenticatedUser = {
  id: 'ger-fenix',
  email: 'gerente@teste.local',
  role: Role.gerente,
  name: 'Mariana',
  tenantId: 't1',
};

function serviceComEscopo(captura: {
  equipeWhere?: unknown;
  userWhere?: unknown;
}) {
  const prisma = {
    lead: {
      count: async () => 0,
      findMany: async () => [],
    },
    equipe: {
      findMany: async ({ where }: { where: unknown }) => {
        captura.equipeWhere = where;
        return [
          {
            id: 'eq-fenix',
            name: 'FENIX',
            status: UserStatus.ativo,
            gerente: { id: 'ger-fenix', name: 'Mariana' },
            membros: [{ id: 'cor-fenix' }],
          },
        ];
      },
    },
    user: {
      findMany: async ({ where }: { where: { id?: { in?: string[] } } }) => {
        captura.userWhere = where;
        const ids = where.id?.in ?? [];
        return [
          {
            id: 'ger-fenix',
            name: 'Mariana',
            role: Role.gerente,
            equipe: null,
            equipeGerenciada: { id: 'eq-fenix', name: 'FENIX' },
          },
          {
            id: 'cor-fenix',
            name: 'Beatriz',
            role: Role.corretor,
            equipe: { id: 'eq-fenix', name: 'FENIX' },
            equipeGerenciada: null,
          },
          {
            id: 'cor-titas',
            name: 'Fernando',
            role: Role.corretor,
            equipe: { id: 'eq-titas', name: 'TITAS' },
            equipeGerenciada: null,
          },
        ].filter((user) => ids.length === 0 || ids.includes(user.id));
      },
    },
  };

  return new LeadsService(
    prisma as never,
    {} as never,
    {
      getVisibleCorretorIds: async () => ['ger-fenix', 'cor-fenix'],
    } as never,
    {} as never,
    {} as never,
    { loadFunilContext: async () => ({}) } as never,
    {} as never,
    { listOnlineUserIds: async () => [] } as never,
    {} as never,
    {} as never,
  );
}

test('gerente só vê a própria equipe na distribuição', async () => {
  const captura: { equipeWhere?: unknown; userWhere?: unknown } = {};
  const resumo = await serviceComEscopo(captura).distribuirResumo(gerente);

  assert.deepEqual(captura.equipeWhere, {
    tenantId: 't1',
    gerenteId: 'ger-fenix',
  });
  assert.deepEqual(
    (captura.userWhere as { id: { in: string[] } }).id.in.sort(),
    ['cor-fenix', 'ger-fenix'],
  );
  assert.deepEqual(
    resumo.corretores.map((corretor) => corretor.id).sort(),
    ['cor-fenix', 'ger-fenix'],
  );
  assert.equal(
    resumo.corretores.some((corretor) => corretor.nome === 'Fernando'),
    false,
  );
});

test('gerente não distribui lead para corretor de outra equipe', async () => {
  const service = serviceComEscopo({});
  await assert.rejects(
    () =>
      service.distribuirCorretores(
        {
          modo: 'corretores',
          leadIds: ['lead-1'],
          alocacoes: [{ corretorId: 'cor-titas', quantidade: 1 }],
        },
        gerente,
      ),
    (err: unknown) =>
      err instanceof BadRequestException &&
      String(err.message).includes('sua equipe'),
  );
});
