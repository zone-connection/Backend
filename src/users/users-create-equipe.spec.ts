import 'reflect-metadata';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Role, TenantPlano, UserStatus } from '@prisma/client';
import { UsersService } from './users.service';
import type { AuthenticatedUser } from '../common/types/authenticated-user';
import type { CreateUserDto } from './dto/create-user.dto';

const gerente: AuthenticatedUser = {
  id: 'gerente-1',
  email: 'gerente@imob.com',
  name: 'Henrique',
  role: Role.gerente,
  tenantId: 'tenant-1',
};

const admin: AuthenticatedUser = {
  id: 'admin-1',
  email: 'admin@imob.com',
  name: 'Admin',
  role: Role.admin,
  tenantId: 'tenant-1',
};

function dto(role: Role = Role.corretor): CreateUserDto {
  return {
    name: 'Novo Corretor',
    email: 'novo@imob.com',
    password: 'Senha@123',
    role,
  };
}

function serviceFor(options: {
  equipeId?: string | null;
  created?: { equipeId?: string | null };
}) {
  const created: Array<Record<string, unknown>> = [];
  const prisma = {
    tenant: {
      findUnique: async () => ({
        maxUsuarios: 30,
        usuariosExtras: 0,
        plano: TenantPlano.ouro,
        modules: { financeiro: false },
      }),
    },
    user: {
      count: async () => 1,
      findFirst: async () => null,
      findMany: async () => [],
      create: async (args: { data: Record<string, unknown> }) => {
        created.push(args.data);
        options.created = { equipeId: (args.data.equipeId as string | undefined) ?? null };
        return {
          id: 'user-novo',
          name: args.data.name,
          email: args.data.email,
          notifyEmail: null,
          role: args.data.role,
          status: UserStatus.ativo,
        };
      },
    },
    equipe: {
      findFirst: async () =>
        options.equipeId ? { id: options.equipeId } : null,
    },
  };

  const service = new UsersService(
    prisma as never,
    {} as never,
    {} as never,
    { sendNewUser: async () => undefined } as never,
  );

  return { service, created };
}

describe('cadastro de usuário pelo gerente', () => {
  it('vincula o corretor na equipe do gerente', async () => {
    const { service, created } = serviceFor({ equipeId: 'equipe-1' });

    await service.create(dto(), gerente);

    assert.equal(created[0]?.equipeId, 'equipe-1');
  });

  it('deixa o corretor sem equipe quando o gerente também não tem equipe', async () => {
    const { service, created } = serviceFor({ equipeId: null });

    await service.create(dto(), gerente);

    assert.equal(created.length, 1);
    assert.equal(created[0]?.equipeId, undefined);
  });

  it('não altera o cadastro feito pelo administrador', async () => {
    const { service, created } = serviceFor({ equipeId: 'equipe-1' });

    await service.create(dto(), admin);

    assert.equal(created[0]?.equipeId, undefined);
  });
});
