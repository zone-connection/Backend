import 'reflect-metadata';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { ROLES_KEY } from '../common/decorators/roles.decorator';
import { CrmComercialController } from './crm-comercial.controller';
import { CrmComercialService } from './crm-comercial.service';

const user = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  role: Role.super_admin,
  tenantId: null,
  name: 'Super',
  email: 's@z.test',
};

describe('crm-comercial permissao', () => {
  it('restringe o controller ao super admin', () => {
    const roles = Reflect.getMetadata(ROLES_KEY, CrmComercialController) as Role[];
    assert.deepEqual(roles, [Role.super_admin]);
  });
});

describe('crm-comercial regras', () => {
  it('bloqueia imobiliária repetida pelo nome e cidade', async () => {
    const prisma = {
      prospectStage: { findFirst: async () => ({ id: 'stage-1' }) },
      prospectCompany: {
        findFirst: async () => ({ id: 'existente' }),
      },
    };
    const catalog = { ensureDefaults: async () => undefined };
    const service = new CrmComercialService(prisma as never, catalog as never);
    await assert.rejects(
      () =>
        service.createCompany(
          { nome: 'Aurora', cidade: 'Campinas' },
          user as never,
        ),
      (err: unknown) => err instanceof ConflictException,
    );
  });

  it('exige motivo ao marcar como perdida', async () => {
    const prisma = {
      prospectOpportunity: {
        findUnique: async () => ({
          id: 'op-1',
          companyId: 'co-1',
          stageId: 'st-1',
          semProximaAcao: '',
          convertidaEm: null,
          tenantId: null,
          stage: { nome: 'Em negociação' },
          company: { nome: 'Aurora' },
        }),
      },
      prospectStage: {
        findUnique: async () => ({
          id: 'st-lost',
          ativo: true,
          kind: 'perdido',
          slug: 'perdido',
          nome: 'Perdido',
        }),
      },
    };
    const catalog = { ensureDefaults: async () => undefined };
    const service = new CrmComercialService(prisma as never, catalog as never);
    await assert.rejects(
      () => service.moveOpportunity('op-1', { stageId: 'st-lost' }, user as never),
      (err: unknown) => err instanceof BadRequestException,
    );
  });

  it('permite avançar a etapa sem próxima atividade', async () => {
    let etapa = '';
    const prisma = {
      prospectOpportunity: {
        findUnique: async () => ({
          id: 'op-1',
          companyId: 'co-1',
          stageId: 'st-1',
          semProximaAcao: '',
          convertidaEm: null,
          tenantId: null,
          stage: { nome: 'Não contatado' },
          company: { nome: 'Aurora' },
        }),
      },
      prospectStage: {
        findUnique: async () => ({
          id: 'st-2',
          ativo: true,
          kind: 'aberto',
          slug: 'primeiro-contato',
          nome: 'Primeiro contato',
        }),
      },
      prospectActivity: {
        count: async () => 0,
        findMany: async () => [],
      },
      prospectCompany: {
        findUnique: async () => ({
          id: 'co-1',
          nome: 'Aurora',
          contatos: [],
          atividades: [],
          interacoes: [],
          objecoes: [],
          oportunidade: null,
        }),
      },
      $transaction: async (fn: (tx: unknown) => Promise<void>) => {
        await fn({
          prospectOpportunity: {
            update: async ({ data }: { data: { stageId: string } }) => {
              etapa = data.stageId;
              return {};
            },
          },
          prospectInteraction: { create: async () => ({}) },
        });
      },
    };
    const catalog = { ensureDefaults: async () => undefined };
    const service = new CrmComercialService(prisma as never, catalog as never);
    await service.moveOpportunity('op-1', { stageId: 'st-2' }, user as never);
    assert.equal(etapa, 'st-2');
  });
});
