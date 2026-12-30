import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { ConfigService } from '@nestjs/config';
import { Role } from '@prisma/client';
import { Discador3cService } from './discador-3c.service';

const config = {
  get: (key: string) => (key === 'JWT_ACCESS_SECRET' ? 'x'.repeat(48) : undefined),
} as ConfigService;

function memoria() {
  const chamadas: Array<Record<string, unknown>> = [];
  const leads = [
    {
      id: 'lead-1',
      tenantId: 'tenant-1',
      telefone: '(81) 98851-7136',
      corretorId: 'corretor-1',
      perdidoAt: null,
    },
  ];
  let conexao: Record<string, unknown> | null = null;
  const prisma = {
    tenant: {
      findUnique: async () => ({ id: 'tenant-1' }),
    },
    tenantDiscadorConexao: {
      upsert: async ({ create, update }: { create: Record<string, unknown>; update: Record<string, unknown> }) => {
        conexao = { id: 'cx-1', ...(conexao ?? create), ...update, ativo: true };
        return conexao;
      },
      findMany: async () => (conexao ? [conexao] : []),
      findUnique: async () => conexao,
      update: async ({ data }: { data: Record<string, unknown> }) => {
        conexao = { ...conexao, ...data };
        return conexao;
      },
    },
    lead: {
      findFirst: async ({ where }: { where: { telefone?: string; id?: string } }) =>
        leads.find((lead) => (where.id ? lead.id === where.id : lead.telefone === where.telefone)) ?? null,
      findMany: async () => leads,
    },
    integracaoChamada: {
      findUnique: async ({ where }: { where: { tenantId_externalId: { externalId: string } } }) =>
        chamadas.find((item) => item.externalId === where.tenantId_externalId.externalId) ?? null,
      findFirst: async ({ where }: { where: { id: string; leadId: string } }) =>
        chamadas.find((item) => item.id === where.id && item.leadId === where.leadId) ?? null,
      findMany: async ({ where }: { where: { leadId: string } }) =>
        chamadas.filter((item) => item.leadId === where.leadId),
      upsert: async ({ create, update }: { create: Record<string, unknown>; update: Record<string, unknown> }) => {
        const atual = chamadas.findIndex((item) => item.externalId === create.externalId);
        if (atual >= 0) chamadas[atual] = { ...chamadas[atual], ...update };
        else chamadas.push(create);
        return chamadas.at(-1);
      },
    },
  };
  return { prisma, chamadas, get conexao() { return conexao; } };
}

describe('discador 3C', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('recusa token que não é de serviço', async () => {
    const { prisma } = memoria();
    const service = new Discador3cService(prisma as never, config);
    await assert.rejects(
      () => service.salvar(
        { id: 'u', role: Role.super_admin, tenantId: null } as never,
        { tenantSlug: 'edu-imob', dominio: 'eduimoveis', campanhaId: '305535', token: 'pessoal' },
      ),
      /token de serviço/,
    );
  });

  it('grava a ligação no lead, guarda o áudio e não apaga a transcrição', async () => {
    const banco = memoria();
    global.fetch = (async (url: string) => {
      if (String(url).includes('/recording')) {
        return new Response(Buffer.from('audio'), { status: 200, headers: { 'content-type': 'audio/mpeg' } });
      }
      return new Response(JSON.stringify({
        data: [{
          id: 'call-1',
          call_date: '2026-12-10 15:36:39',
          number: '5581988517136',
          qualification: 'agendado',
          qualification_note: 'quer visitar sábado',
          readable_status_text: 'Atendida',
          speaking_time: '00:01:12',
          transcription: '',
          recording: 'https://app.3c.plus/api/v1/calls/call-1/recording',
        }],
        meta: { pagination: { total_pages: 1, current_page: 1 } },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;

    const service = new Discador3cService(banco.prisma as never, config);
    await service.salvar(
      { id: 'u', role: Role.super_admin, tenantId: null } as never,
      { tenantSlug: 'edu-imob', dominio: 'eduimoveis', campanhaId: '305535', token: '3cs_teste' },
    );

    const salva = banco.chamadas[0];
    assert.equal(salva.leadId, 'lead-1');
    assert.equal(salva.telefone, '(81) 98851-7136');
    assert.equal(salva.resultado, 'agendado');
    assert.match(String(salva.resumo), /Atendida/);
    assert.match(String(salva.resumo), /quer visitar sábado/);
    assert.equal(salva.audioUrl, 'https://app.3c.plus/api/v1/calls/call-1/recording');
    assert.equal(String(banco.conexao?.token).startsWith('3cs_'), false);

    banco.chamadas[0].transcricao = 'texto que já estava';
    await service.sincronizarTodas();
    assert.equal(banco.chamadas[0].transcricao, 'texto que já estava');

    const lista = await service.listarDoLead(
      { id: 'corretor-1', role: Role.corretor, tenantId: 'tenant-1' } as never,
      'lead-1',
    );
    assert.equal(lista[0].temAudio, true);
    assert.equal(lista[0].audioUrl, '/api/leads/lead-1/chamadas/' + lista[0].id + '/audio');
    assert.equal(String(lista[0].audioUrl).includes('3c.plus'), false);

    await assert.rejects(
      () => service.listarDoLead(
        { id: 'outro', role: Role.corretor, tenantId: 'tenant-1' } as never,
        'lead-1',
      ),
      /não encontrado/,
    );
  });
});
