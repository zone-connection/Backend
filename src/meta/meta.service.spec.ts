import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Prisma } from '@prisma/client';
import { MetaService } from './meta.service';
import type { MetaGraphApiService } from './meta-graph-api.service';

const PAGE_ID = '1171170866089778';
const TENANT_ID = 'tenant-zone-1';
const LEADGEN_ID = 'leadgen-real-1';

function p2002() {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint', {
    code: 'P2002',
    clientVersion: 'test',
  });
}

function payload(pageId = PAGE_ID, leadgenId = LEADGEN_ID) {
  return {
    object: 'page',
    entry: [
      {
        id: pageId,
        changes: [
          {
            field: 'leadgen',
            value: {
              leadgen_id: leadgenId,
              page_id: pageId,
              form_id: 'form-1',
              campaign_id: 'should-not-break',
            },
          },
        ],
      },
    ],
  };
}

function createService(opts: {
  connection?: { tenantId: string; pageAccessToken: string } | null;
  inactive?: { tenantId: string } | null;
  graphLead?: {
    id: string;
    field_data: { name: string; values: string[] }[];
    form_id?: string;
    ad_id?: string;
  };
  graphForms?: { id: string; name?: string }[];
  graphFormLeads?: {
    id: string;
    field_data: { name: string; values: string[] }[];
    form_id?: string;
  }[];
  graphError?: Error;
  duplicateDelivery?: boolean;
  existingLink?: { leadId: string } | null;
  existingLeadgenIds?: string[];
  existingLeads?: Array<{
    id: string;
    tipoRenda?: string | null;
    [key: string]: unknown;
  }>;
  reengajamentos?: string[];
  leadUpdates?: Record<string, unknown>[];
}) {
  const createdLeads: unknown[] = [];
  const deletedKeys: string[] = [];
  const upserts: unknown[] = [];

  const prisma = {
    tenantMetaConnection: {
      findFirst: async (args: {
        where: { pageId: string; ativo?: boolean };
      }) => {
        if (args.where.ativo === true) {
          return opts.connection ?? null;
        }
        if (opts.connection) return { ...opts.connection, ativo: true };
        if (opts.inactive) return { ...opts.inactive, ativo: false };
        return null;
      },
      findMany: async () =>
        opts.connection
          ? [{ ...opts.connection, pageId: PAGE_ID }]
          : [],
    },
    metaWebhookDelivery: {
      create: async () => {
        if (opts.duplicateDelivery) throw p2002();
        return { id: 'delivery-1' };
      },
      delete: async (args: { where: { deliveryKey: string } }) => {
        deletedKeys.push(args.where.deliveryKey);
        return {};
      },
    },
    leadMetaLink: {
      findUnique: async (args: { where: { leadgenId: string } }) => {
        if (opts.existingLeadgenIds?.includes(args.where.leadgenId)) {
          return { leadId: 'already-there' };
        }
        return opts.existingLink ?? null;
      },
      upsert: async (args: unknown) => {
        upserts.push(args);
        return {};
      },
    },
    lead: {
      findFirst: async () => null,
      findMany: async () => opts.existingLeads ?? [],
      findUnique: async (args: { where: { id: string } }) => {
        const row = (opts.existingLeads ?? []).find(
          (lead) => lead.id === args.where.id,
        );
        if (!row) return null;
        return { tipoRenda: row.tipoRenda ?? null };
      },
      create: async (args: { data: Record<string, unknown> }) => {
        const row = { id: 'crm-lead-1', tags: [], ...args.data };
        createdLeads.push(row);
        return row;
      },
      update: async (args: { data: Record<string, unknown> }) => {
        opts.leadUpdates?.push(args.data);
        return {};
      },
    },
    empreendimento: {
      findFirst: async () => null,
    },
    leadEmpreendimentoInteresse: {
      create: async () => ({}),
    },
    tenantMetaFormEquipe: {
      findFirst: async () => null,
    },
    leadInscricaoCampanha: {
      create: async () => ({ id: 'inscricao-1' }),
    },
    leadReatribuicao: {
      findFirst: async () => null,
    },
  };

  const graphApi = {
    fetchLead: async () => {
      if (opts.graphError) throw opts.graphError;
      return (
        opts.graphLead ?? {
          id: LEADGEN_ID,
          field_data: [
            { name: 'full_name', values: ['Ana Silva'] },
            { name: 'email', values: ['ana@example.com'] },
            { name: 'phone_number', values: ['11999998888'] },
          ],
        }
      );
    },
    listLeadgenForms: async () => opts.graphForms ?? [{ id: 'form-1' }],
    listFormLeads: async () => opts.graphFormLeads ?? [],
    subscribePageLeadgen: async () => undefined,
    fetchAdAttribution: async () => ({
      campaignId: 'camp-1',
      campaignName: 'Campanha Lançamento',
      adId: opts.graphLead?.ad_id ?? null,
      adName: 'Anúncio principal',
      formId: 'form-1',
      formName: 'Formulário site',
      costPerLead: 18.5,
      costCurrency: 'BRL',
    }),
  };

  const service = new MetaService(
    prisma as never,
    { get: () => undefined } as never,
    graphApi as unknown as MetaGraphApiService,
    {
      notifyNewLead: async () => undefined,
      notifyReengajamento: async (params: { userId: string }) => {
        opts.reengajamentos?.push(params.userId);
      },
    } as never,
    {
      comercialPlacement: async () => ({ funilId: 'funil-1', stage: 'novo' }),
    } as never,
    { atribuirNovoLead: async () => undefined } as never,
    {
      isRhForm: async () => false,
      candidatoIdByLeadgen: async () => null,
      settle: async () => ({
        candidatoId: 'cand-1',
        created: true,
        reengaged: false,
        duplicate: false,
      }),
    } as never,
  );

  return { service, createdLeads, deletedKeys, upserts };
}

describe('MetaService.handleWebhook', () => {
  it('page_id desconhecido: HTTP-equivalente 200, sem criar lead', async () => {
    const { service, createdLeads } = createService({ connection: null });
    const result = await service.handleWebhook(payload());
    assert.deepEqual(result, { ok: true, leadIds: [] });
    assert.equal(createdLeads.length, 0);
  });

  it('TenantMetaConnection inativa: não cria lead', async () => {
    const { service, createdLeads } = createService({
      connection: null,
      inactive: { tenantId: TENANT_ID },
    });
    const result = await service.handleWebhook(payload());
    assert.deepEqual(result, { ok: true, leadIds: [] });
    assert.equal(createdLeads.length, 0);
  });

  it('connection ativa + Graph OK: cria lead no tenant da connection', async () => {
    const { service, createdLeads, upserts } = createService({
      connection: { tenantId: TENANT_ID, pageAccessToken: 'page-token' },
    });
    const result = await service.handleWebhook(payload());
    assert.deepEqual(result, { ok: true, leadIds: ['crm-lead-1'] });
    const created = createdLeads[0] as {
      tenantId: string;
      nome: string;
      funilId: string;
      stage: string;
    };
    assert.equal(created.tenantId, TENANT_ID);
    assert.equal(created.nome, 'Ana Silva');
    assert.equal(created.funilId, 'funil-1');
    assert.equal(created.stage, 'novo');
    assert.equal(upserts.length, 1);
  });

  it('mapeia WhatsApp e e-mail com rótulo customizado do Instant Form', async () => {
    const { service, createdLeads } = createService({
      connection: { tenantId: TENANT_ID, pageAccessToken: 'page-token' },
      graphLead: {
        id: LEADGEN_ID,
        field_data: [
          { name: 'full_name', values: ['Denis Santos'] },
          { name: 'Qual seu WhatsApp?', values: ['14996516819'] },
          { name: 'E-mail para contato', values: ['denis@casa.com'] },
        ],
      },
    });
    await service.handleWebhook(payload());
    const created = createdLeads[0] as {
      nome: string;
      telefone: string;
      email: string;
    };
    assert.equal(created.nome, 'Denis Santos');
    assert.equal(created.telefone, '(14) 99651-6819');
    assert.equal(created.email, 'denis@casa.com');
  });

  it('preenche dados do form e ignora corretor/equipe', async () => {
    const { service, createdLeads } = createService({
      connection: { tenantId: TENANT_ID, pageAccessToken: 'page-token' },
      graphLead: {
        id: LEADGEN_ID,
        field_data: [
          { name: 'full_name', values: ['Paulo Carvalho'] },
          { name: 'phone_number', values: ['28999241253'] },
          { name: 'email', values: ['paulo@casa.com'] },
          { name: 'Cidade', values: ['Vitória'] },
          { name: 'Bairro', values: ['Centro'] },
          { name: 'Renda mensal', values: ['R$ 8.000'] },
          { name: 'Tipo de renda', values: ['CLT'] },
          { name: 'Estado civil', values: ['Casado'] },
          { name: 'CPF', values: ['12345678901'] },
          { name: 'Orçamento', values: ['450000'] },
          { name: 'Empreendimento', values: ['Metrocasa Clube'] },
          { name: 'Corretor', values: ['João'] },
          { name: 'Equipe', values: ['Vendas 1'] },
        ],
      },
    });
    await service.handleWebhook(payload());
    const created = createdLeads[0] as Record<string, unknown>;
    assert.equal(created.nome, 'Paulo Carvalho');
    assert.equal(created.telefone, '(28) 99924-1253');
    assert.equal(created.email, 'paulo@casa.com');
    assert.equal(created.cidade, 'Vitória');
    assert.equal(created.bairro, 'Centro');
    assert.equal(created.renda, 8000);
    assert.equal(created.tipoRenda, 'CLT');
    assert.equal(created.estadoCivil, 'Casado');
    assert.equal(created.cpf, '123.456.789-01');
    assert.equal(created.orcamentoMax, 450000);
    assert.equal(created.corretorId, undefined);
    assert.equal(created.equipeId, undefined);
    const tags = created.tags as string[];
    assert.equal(tags.some((t) => /corretor|equipe/i.test(t)), false);
  });

  it('não usa tenant default quando a connection aponta para outro tenant', async () => {
    const { service, createdLeads } = createService({
      connection: {
        tenantId: 'tenant-imobiliaria-x',
        pageAccessToken: 'page-token',
      },
    });
    await service.handleWebhook(payload());
    assert.equal(
      (createdLeads[0] as { tenantId: string }).tenantId,
      'tenant-imobiliaria-x',
    );
  });

  it('Graph API com erro: propaga e libera a chave de idempotência', async () => {
    const { service, deletedKeys } = createService({
      connection: { tenantId: TENANT_ID, pageAccessToken: 'page-token' },
      graphError: new Error('Meta Graph API: Invalid OAuth access token'),
    });
    await assert.rejects(
      () => service.handleWebhook(payload()),
      /Invalid OAuth access token/,
    );
    assert.deepEqual(deletedKeys, [`leadgen:${LEADGEN_ID}`]);
  });

  it('lead duplicado (P2002): não cria segundo lead', async () => {
    const { service, createdLeads } = createService({
      connection: { tenantId: TENANT_ID, pageAccessToken: 'page-token' },
      duplicateDelivery: true,
      existingLink: { leadId: 'already-there' },
    });
    const result = await service.handleWebhook(payload());
    assert.deepEqual(result, { ok: true, leadIds: ['already-there'] });
    assert.equal(createdLeads.length, 0);
  });

  it('payload inválido: ok sem leads', async () => {
    const { service } = createService({
      connection: { tenantId: TENANT_ID, pageAccessToken: 'page-token' },
    });
    const result = await service.handleWebhook({ object: 'page', entry: [] });
    assert.deepEqual(result, { ok: true, leadIds: [] });
  });

  it('reinscrição de cliente já cadastrado não cria outro lead e avisa o corretor', async () => {
    const reengajamentos: string[] = [];
    const { service, createdLeads, upserts } = createService({
      connection: { tenantId: TENANT_ID, pageAccessToken: 'page-token' },
      existingLeads: [
        {
          id: 'lead-antigo',
          nome: 'Ana Silva',
          telefone: '(11) 99999-8888',
          origem: 'Facebook Ads',
          cidade: 'São Paulo',
          corretorId: 'corretor-1',
          perdidoAt: null,
          tags: [],
          createdAt: new Date('2026-11-01T00:00:00.000Z'),
          metaLink: { id: 'link-1' },
        },
      ],
      reengajamentos,
    });
    const result = await service.handleWebhook(payload());
    assert.equal(createdLeads.length, 0);
    assert.equal(upserts.length, 0);
    assert.deepEqual(reengajamentos, ['corretor-1']);
    assert.deepEqual(result, { ok: true, leadIds: ['lead-antigo'] });
  });

  it('telefone da base fria sem máscara não cria outro lead', async () => {
    const { service, createdLeads } = createService({
      connection: { tenantId: TENANT_ID, pageAccessToken: 'page-token' },
      existingLeads: [
        {
          id: 'lead-frio',
          nome: 'Maria',
          telefone: '11999998888',
          origem: 'Base fria',
          cidade: 'Recife',
          corretorId: null,
          perdidoAt: null,
          tags: [],
          createdAt: new Date('2026-11-01T00:00:00.000Z'),
          metaLink: null,
        },
      ],
    });
    const result = await service.handleWebhook(payload());
    assert.equal(createdLeads.length, 0);
    assert.deepEqual(result, { ok: true, leadIds: ['lead-frio'] });
  });

  it('reinscrição preenche tipo de renda quando o lead ainda não tem', async () => {
    const leadUpdates: Record<string, unknown>[] = [];
    const { service, createdLeads } = createService({
      connection: { tenantId: TENANT_ID, pageAccessToken: 'page-token' },
      existingLeads: [
        {
          id: 'lead-antigo',
          nome: 'Ana Silva',
          telefone: '(11) 99999-8888',
          origem: 'Facebook Ads',
          cidade: 'São Paulo',
          corretorId: 'corretor-1',
          perdidoAt: null,
          tags: [],
          tipoRenda: null,
          createdAt: new Date('2026-11-01T00:00:00.000Z'),
          metaLink: { id: 'link-1' },
        },
      ],
      graphLead: {
        id: LEADGEN_ID,
        field_data: [
          { name: 'full_name', values: ['Ana Silva'] },
          { name: 'phone_number', values: ['11999998888'] },
          { name: 'Qual o tipo da sua renda?', values: ['CLT'] },
        ],
      },
      leadUpdates,
    });
    await service.handleWebhook(payload());
    assert.equal(createdLeads.length, 0);
    assert.deepEqual(leadUpdates, [{ tipoRenda: 'CLT' }]);
  });

  it('ping dummy da ferramenta de teste: cria lead sem chamar Graph API', async () => {
    const { service, createdLeads } = createService({
      connection: { tenantId: TENANT_ID, pageAccessToken: 'page-token' },
      graphError: new Error('não deveria buscar lead dummy'),
    });
    const result = await service.handleWebhook(
      payload('444444444444', '444444444444'),
    );
    assert.deepEqual(result, { ok: true, leadIds: ['crm-lead-1'] });
    const created = createdLeads[0] as { nome: string; tenantId: string };
    assert.equal(created.nome, 'Lead de teste Meta');
    assert.equal(created.tenantId, TENANT_ID);
  });
});

describe('MetaService.syncActiveConnections', () => {
  it('importa lead real da Graph e ignora placeholder da ferramenta de teste', async () => {
    const { service, createdLeads } = createService({
      connection: { tenantId: TENANT_ID, pageAccessToken: 'page-token' },
      graphFormLeads: [
        {
          id: '1054456354112245',
          field_data: [
            {
              name: 'full_name',
              values: ['<test lead: dummy data for full_name>'],
            },
          ],
        },
        {
          id: '1563367468605320',
          field_data: [
            { name: 'full_name', values: ['Carmen Guimaraes'] },
            { name: 'phone_number', values: ['14996516819'] },
          ],
        },
      ],
    });
    const result = await service.syncActiveConnections();
    assert.equal(result.created, 1);
    assert.equal(result.skipped, 1);
    assert.equal(createdLeads.length, 1);
    assert.equal((createdLeads[0] as { nome: string }).nome, 'Carmen Guimaraes');
  });

  it('formulário marcado como RH cria candidato e não cria lead comercial', async () => {
    const createdLeads: unknown[] = [];
    const settled: string[] = [];
    const prisma = {
      tenantMetaConnection: {
        findFirst: async () => ({
          tenantId: TENANT_ID,
          pageAccessToken: 'page-token',
        }),
        findMany: async () => [],
      },
      metaWebhookDelivery: {
        create: async () => ({ id: 'delivery-1' }),
        delete: async () => ({}),
      },
      leadMetaLink: {
        findUnique: async () => null,
        upsert: async () => ({}),
      },
      lead: {
        create: async (args: { data: Record<string, unknown> }) => {
          createdLeads.push(args.data);
          return { id: 'crm-lead-1', ...args.data };
        },
      },
    };
    const service = new MetaService(
      prisma as never,
      { get: () => undefined } as never,
      {
        fetchLead: async () => ({
          id: LEADGEN_ID,
          form_id: 'form-rh',
          field_data: [
            { name: 'full_name', values: ['Ana Silva'] },
            { name: 'phone_number', values: ['11999998888'] },
          ],
        }),
        fetchAdAttribution: async () => ({
          campaignId: 'camp-rh',
          campaignName: 'Recrutamento de corretores',
          adId: null,
          adName: null,
          formId: 'form-rh',
          formName: 'Quero ser corretor',
          costPerLead: null,
          costCurrency: 'BRL',
        }),
      } as never,
      { notifyNewLead: async () => undefined } as never,
      { comercialPlacement: async () => ({ funilId: 'funil-1', stage: 'novo' }) } as never,
      { atribuirNovoLead: async () => undefined } as never,
      {
        isRhForm: async (_tenantId: string, formId?: string | null) =>
          formId === 'form-rh',
        candidatoIdByLeadgen: async () => null,
        settle: async (params: { leadgenId: string }) => {
          settled.push(params.leadgenId);
          return {
            candidatoId: 'cand-1',
            created: true,
            reengaged: false,
            duplicate: false,
          };
        },
      } as never,
    );

    const rhPayload = payload();
    rhPayload.entry[0].changes[0].value.form_id = 'form-rh';
    const result = await service.handleWebhook(rhPayload);
    assert.deepEqual(result, { ok: true, leadIds: ['cand-1'] });
    assert.equal(createdLeads.length, 0);
    assert.deepEqual(settled, [LEADGEN_ID]);
  });

  it('não reimporta leadgen já vinculado', async () => {
    const { service, createdLeads } = createService({
      connection: { tenantId: TENANT_ID, pageAccessToken: 'page-token' },
      existingLeadgenIds: ['1563367468605320'],
      graphFormLeads: [
        {
          id: '1563367468605320',
          field_data: [{ name: 'full_name', values: ['Carmen Guimaraes'] }],
        },
      ],
    });
    const result = await service.syncActiveConnections();
    assert.equal(result.created, 0);
    assert.equal(result.skipped, 1);
    assert.equal(createdLeads.length, 0);
  });
});
