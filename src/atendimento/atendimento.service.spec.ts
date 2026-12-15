import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Role } from '@prisma/client';
import { AtendimentoService } from './atendimento.service';

describe('AtendimentoService sem cadência', () => {
  it('abre o checklist do lead sem criar nem alterar lead', async () => {
    const writes = { create: 0, update: 0, delete: 0, upsert: 0 };
    const prisma = {
      lead: {
        findFirst: async () => ({ id: 'lead-1', funilId: 'funil-1' }),
        create: async () => {
          writes.create += 1;
          return {};
        },
        update: async () => {
          writes.update += 1;
          return {};
        },
        delete: async () => {
          writes.delete += 1;
          return {};
        },
        upsert: async () => {
          writes.upsert += 1;
          return {};
        },
      },
      tenant: {
        findUnique: async () => ({ checklistAtivo: true }),
      },
      checklistModelo: {
        findMany: async () => [
          {
            id: 'modelo-1',
            nome: 'Qualidade',
            itens: [
              { id: 'item-1', modeloId: 'modelo-1', texto: 'Interesse', obrigatorio: true, ordem: 1 },
            ],
          },
        ],
      },
      checklistMarcacao: {
        findMany: async () => [{ itemId: 'item-1' }],
      },
    };
    const service = new AtendimentoService(prisma as never);
    const painel = await service.painel(
      {
        id: 'user-1',
        email: 'admin@zone.test',
        role: Role.admin,
        name: 'Admin',
        tenantId: 'tenant-a',
      },
      'lead-1',
    );
    assert.equal(painel.checklistAtivo, true);
    assert.equal(painel.checklist?.completo, true);
    assert.equal('cadencia' in painel, false);
    assert.deepEqual(writes, { create: 0, update: 0, delete: 0, upsert: 0 });
  });
});
