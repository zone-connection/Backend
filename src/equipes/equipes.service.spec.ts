import assert from 'node:assert/strict';
import test from 'node:test';
import { BadRequestException } from '@nestjs/common';
import { Role, UserStatus } from '@prisma/client';
import { EquipesService } from './equipes.service';
import type { AuthenticatedUser } from '../common/types/authenticated-user';

const admin: AuthenticatedUser = {
  id: 'admin-1',
  email: 'admin@teste.local',
  role: Role.admin,
  name: 'Admin',
  tenantId: 't1',
};

function equipeSalva(membroIds: string[]) {
  return {
    id: 'eq-1',
    name: 'Fenix',
    status: UserStatus.ativo,
    gerenteId: 'ger-1',
    createdAt: new Date(),
    updatedAt: new Date(),
    gerente: {
      id: 'ger-1',
      name: 'Gerente',
      email: 'gerente@teste.local',
      role: Role.gerente,
      status: UserStatus.ativo,
    },
    membros: membroIds.map((id) => ({
      id,
      name: id,
      email: `${id}@teste.local`,
      role: Role.corretor,
      status: UserStatus.ativo,
    })),
    funis: [],
  };
}

test('corretor inativo da equipe não bloqueia a entrada de outro', async () => {
  const gravados: string[][] = [];
  const users = [
    {
      id: 'inativo-1',
      name: 'Marcela',
      role: Role.corretor,
      status: UserStatus.inativo,
      equipeId: 'eq-1',
    },
    {
      id: 'novo-1',
      name: 'Novo',
      role: Role.corretor,
      status: UserStatus.ativo,
      equipeId: null,
    },
  ];

  const prisma = {
    equipe: {
      findFirst: async () => ({ id: 'eq-1', gerenteId: 'ger-1' }),
      update: async () => ({}),
      findUniqueOrThrow: async () => equipeSalva(['novo-1']),
    },
    user: {
      findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
        users.filter((user) => where.id.in.includes(user.id)),
      updateMany: async ({
        where,
      }: {
        where: { id?: { in?: string[]; notIn?: string[] } };
      }) => {
        if (where.id?.in) gravados.push(where.id.in);
        return { count: 1 };
      },
    },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
  };

  const service = new EquipesService(
    prisma as never,
    { mapFromRows: () => ({}) } as never,
  );

  const salva = await service.update(
    'eq-1',
    { membroIds: ['inativo-1', 'novo-1'] },
    admin,
  );

  assert.deepEqual(gravados, [['novo-1']]);
  assert.equal(salva.membros.some((membro) => membro.id === 'novo-1'), true);
});

test('não inclui corretor inativo que ainda não está na equipe', async () => {
  const prisma = {
    equipe: {
      findFirst: async () => ({ id: 'eq-1', gerenteId: 'ger-1' }),
    },
    user: {
      findMany: async () => [
        {
          id: 'inativo-2',
          name: 'Inativo',
          role: Role.corretor,
          status: UserStatus.inativo,
          equipeId: null,
        },
      ],
    },
  };

  const service = new EquipesService(
    prisma as never,
    { mapFromRows: () => ({}) } as never,
  );

  await assert.rejects(
    () => service.update('eq-1', { membroIds: ['inativo-2'] }, admin),
    (err: unknown) =>
      err instanceof BadRequestException &&
      String(err.message).includes('está inativo'),
  );
});
