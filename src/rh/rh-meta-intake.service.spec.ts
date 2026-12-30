import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { RhEtapa } from '@prisma/client';
import { RhMetaIntakeService } from './rh-meta-intake.service';

describe('RhMetaIntakeService', () => {
  it('só desvia o formulário marcado quando o módulo RH está ligado', async () => {
    const service = new RhMetaIntakeService({
      tenant: {
        findUnique: async () => ({ modules: { rh: true } }),
      },
      tenantMetaRhForm: {
        findFirst: async (args: { where: { formId: string } }) =>
          args.where.formId === 'form-rh' ? { id: 'row-1' } : null,
      },
    } as never);

    assert.equal(await service.isRhForm('t1', 'form-rh'), true);
    assert.equal(await service.isRhForm('t1', 'form-venda'), false);
    assert.equal(await service.isRhForm('t1', null), false);
  });

  it('com o módulo RH desligado o formulário segue como lead comercial', async () => {
    const service = new RhMetaIntakeService({
      tenant: {
        findUnique: async () => ({ modules: { rh: false } }),
      },
      tenantMetaRhForm: {
        findFirst: async () => ({ id: 'row-1' }),
      },
    } as never);

    assert.equal(await service.isRhForm('t1', 'form-rh'), false);
  });

  it('cria candidato novo a partir do formulário da campanha', async () => {
    const created: Record<string, unknown>[] = [];
    const links: Record<string, unknown>[] = [];
    const service = new RhMetaIntakeService({
      rhCandidatoMetaLink: {
        findUnique: async () => null,
        create: async (args: { data: Record<string, unknown> }) => {
          links.push(args.data);
          return args.data;
        },
      },
      rhCandidato: {
        findMany: async () => [],
        create: async (args: { data: Record<string, unknown> }) => {
          created.push(args.data);
          return { id: 'cand-1' };
        },
      },
    } as never);

    const result = await service.settle({
      tenantId: 't1',
      pageId: 'p1',
      leadgenId: 'lg-1',
      mapped: {
        nome: 'Ana Silva',
        telefone: '(11) 99999-8888',
        email: 'ana@example.com',
        cidade: null,
        bairro: null,
        endereco: null,
        cep: null,
        renda: null,
        rendaFaixa: null,
        tipoRenda: null,
        estadoCivil: null,
        cpf: null,
        rg: null,
        orcamentoMax: null,
        quartosMin: null,
        vagasMin: null,
        interesse: null,
        empreendimentoNome: null,
        extraTags: [],
      },
      fields: [{ name: 'CRECI', values: ['12345'] }],
      attribution: {
        campaignId: 'camp-1',
        campaignName: 'Recrutamento de corretores',
        formId: 'form-rh',
        formName: 'Quero ser corretor',
      },
    });

    assert.equal(result.created, true);
    assert.equal(result.candidatoId, 'cand-1');
    assert.equal(created[0]?.nome, 'Ana Silva');
    assert.equal(created[0]?.origem, 'Meta');
    assert.equal(created[0]?.campanhaNome, 'Recrutamento de corretores');
    assert.equal(created[0]?.creci, '12345');
    assert.equal(links[0]?.leadgenId, 'lg-1');
  });

  it('não duplica candidato quando o mesmo telefone já está no processo', async () => {
    const updates: unknown[] = [];
    const service = new RhMetaIntakeService({
      rhCandidatoMetaLink: {
        findUnique: async () => null,
        create: async () => ({}),
      },
      rhCandidato: {
        findMany: async () => [
          {
            id: 'cand-old',
            telefone: '11999998888',
            email: '',
            etapa: RhEtapa.em_contato,
            observacoes: '',
            origem: 'Meta',
            formId: 'form-rh',
            formNome: 'Quero ser corretor',
            creci: null,
            experiencia: '',
          },
        ],
        update: async (args: unknown) => {
          updates.push(args);
          return {};
        },
        create: async () => {
          throw new Error('não deveria criar outro candidato');
        },
      },
      rhCandidatoHistorico: {
        create: async () => ({}),
      },
    } as never);

    const result = await service.settle({
      tenantId: 't1',
      pageId: 'p1',
      leadgenId: 'lg-2',
      mapped: {
        nome: 'Ana Silva',
        telefone: '(11) 99999-8888',
        email: 'ana@example.com',
        cidade: null,
        bairro: null,
        endereco: null,
        cep: null,
        renda: null,
        rendaFaixa: null,
        tipoRenda: null,
        estadoCivil: null,
        cpf: null,
        rg: null,
        orcamentoMax: null,
        quartosMin: null,
        vagasMin: null,
        interesse: null,
        empreendimentoNome: null,
        extraTags: [],
      },
      fields: [],
      attribution: {
        campaignId: 'camp-1',
        campaignName: 'Recrutamento de corretores',
        formId: 'form-rh',
        formName: 'Quero ser corretor',
      },
    });

    assert.equal(result.created, false);
    assert.equal(result.reengaged, true);
    assert.equal(result.candidatoId, 'cand-old');
    assert.equal(updates.length, 1);
  });
});
