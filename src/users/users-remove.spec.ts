import 'reflect-metadata';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Role, UserStatus } from '@prisma/client';
import { UsersService } from './users.service';

type Call = { model: string; op: string; args: unknown };

function fakeTx(
  calls: Call[],
  options?: {
    team?: { id: string; tenantId: string } | null;
    fallbackBusy?: boolean;
    links?: { id: string; imovelId: string }[];
    fallbackLinks?: { imovelId: string }[];
  },
) {
  const model = (name: string) => ({
    deleteMany: async (args: unknown) => {
      calls.push({ model: name, op: 'deleteMany', args });
      return { count: 0 };
    },
    updateMany: async (args: unknown) => {
      calls.push({ model: name, op: 'updateMany', args });
      return { count: 0 };
    },
    update: async (args: unknown) => {
      calls.push({ model: name, op: 'update', args });
      return {};
    },
    findFirst: async (args: unknown) => {
      calls.push({ model: name, op: 'findFirst', args });
      if (name === 'equipe') {
        const where = (args as { where?: { gerenteId?: string } }).where;
        if (where?.gerenteId === 'gerente-1') return options?.team ?? null;
        if (where?.gerenteId === 'admin-1' && options?.fallbackBusy) {
          return { id: 'equipe-admin' };
        }
      }
      return null;
    },
    findMany: async (args: unknown) => {
      calls.push({ model: name, op: 'findMany', args });
      if (name !== 'propostaPublicaLink') return [];
      const where = (args as { where?: { corretorId?: string } }).where;
      if (where?.corretorId === 'corretor-1') return options?.links ?? [];
      if (where?.corretorId === 'admin-1') return options?.fallbackLinks ?? [];
      return [];
    },
  });

  return new Proxy(
    {
      user: {
        ...model('user'),
        delete: async (args: unknown) => {
          calls.push({ model: 'user', op: 'delete', args });
          return {};
        },
      },
    },
    {
      get(target, prop: string) {
        if (prop in target) return (target as Record<string, unknown>)[prop];
        return model(prop);
      },
    },
  );
}

function serviceFor(
  target: { id: string; role: Role },
  tx: unknown,
  counts: { otherAdmins?: number } = {},
) {
  const prisma = {
    user: {
      findFirst: async () => ({
        id: target.id,
        role: target.role,
        status: UserStatus.ativo,
        tenantId: 'tenant-1',
      }),
      count: async () => counts.otherAdmins ?? 1,
    },
    $transaction: async (fn: (client: unknown) => Promise<void>) => fn(tx),
  };
  return new UsersService(
    prisma as never,
    { canAccessCorretor: async () => true } as never,
    {} as never,
    {} as never,
  );
}

const admin = {
  id: 'admin-1',
  role: Role.admin,
  tenantId: 'tenant-1',
} as never;

describe('exclusão de usuário com vínculos', () => {
  it('apaga a conta, reatribui comissão e não apaga o lead', async () => {
    const calls: Call[] = [];
    const service = serviceFor(
      { id: 'corretor-1', role: Role.corretor },
      fakeTx(calls),
    );

    await service.remove('corretor-1', admin);

    const deletedModels = calls
      .filter((call) => call.op === 'delete' || call.op === 'deleteMany')
      .map((call) => call.model);
    assert.equal(deletedModels.includes('lead'), false);
    assert.equal(deletedModels.includes('financeiroComissao'), false);
    assert.equal(deletedModels.includes('processo'), false);
    assert.equal(deletedModels.includes('proposta'), false);
    assert.equal(deletedModels.includes('vendaUsado'), false);
    assert.equal(deletedModels.includes('tarefa'), false);
    assert.equal(deletedModels.includes('user'), true);

    const comissao = calls.find(
      (call) =>
        call.model === 'financeiroComissao' &&
        call.op === 'updateMany' &&
        JSON.stringify(call.args).includes('corretorId'),
    );
    assert.ok(comissao);
    assert.match(JSON.stringify(comissao?.args), /admin-1/);

    const lead = calls.find(
      (call) => call.model === 'lead' && call.op === 'updateMany',
    );
    assert.ok(lead);
    assert.match(JSON.stringify(lead?.args), /null/);
  });

  it('passa a equipe para quem excluiu e mantém a equipe', async () => {
    const calls: Call[] = [];
    const service = serviceFor(
      { id: 'gerente-1', role: Role.gerente },
      fakeTx(calls, { team: { id: 'equipe-1', tenantId: 'tenant-1' } }),
    );

    await service.remove('gerente-1', admin);

    const teamUpdate = calls.find(
      (call) => call.model === 'equipe' && call.op === 'update',
    );
    assert.ok(teamUpdate);
    assert.match(JSON.stringify(teamUpdate?.args), /admin-1/);
    assert.equal(
      calls.some((call) => call.model === 'equipe' && call.op === 'deleteMany'),
      false,
    );
  });

  it('não apaga a proposta quando o link público já existe para quem excluiu', async () => {
    const calls: Call[] = [];
    const service = serviceFor(
      { id: 'corretor-1', role: Role.corretor },
      fakeTx(calls, {
        links: [
          { id: 'link-conflito', imovelId: 'imovel-1' },
          { id: 'link-livre', imovelId: 'imovel-2' },
        ],
        fallbackLinks: [{ imovelId: 'imovel-1' }],
      }),
    );

    await service.remove('corretor-1', admin);

    const linkDelete = calls.find(
      (call) => call.model === 'propostaPublicaLink' && call.op === 'deleteMany',
    );
    assert.ok(linkDelete);
    assert.match(JSON.stringify(linkDelete?.args), /link-conflito/);
    assert.doesNotMatch(JSON.stringify(linkDelete?.args), /link-livre/);

    const linkMove = calls.find(
      (call) => call.model === 'propostaPublicaLink' && call.op === 'updateMany',
    );
    assert.ok(linkMove);
    assert.match(JSON.stringify(linkMove?.args), /link-livre/);
    assert.equal(
      calls.some((call) => call.model === 'proposta' && call.op === 'deleteMany'),
      false,
    );
  });

  it('impede excluir a própria conta e o último administrador', async () => {
    const calls: Call[] = [];
    const self = serviceFor(
      { id: 'admin-1', role: Role.admin },
      fakeTx(calls),
    );
    await assert.rejects(
      () => self.remove('admin-1', admin),
      (err: unknown) => err instanceof ForbiddenException,
    );

    const lastAdmin = serviceFor(
      { id: 'admin-2', role: Role.admin },
      fakeTx(calls),
      { otherAdmins: 0 },
    );
    await assert.rejects(
      () => lastAdmin.remove('admin-2', admin),
      (err: unknown) => err instanceof BadRequestException,
    );
    assert.equal(calls.some((call) => call.op === 'delete'), false);
  });
});
