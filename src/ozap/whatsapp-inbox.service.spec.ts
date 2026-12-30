import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import { Role } from '@prisma/client';
import type { WhatsappInboxService as InboxService } from './whatsapp-inbox.service';

const nodeRequire = createRequire(__filename);
const Module = nodeRequire('module') as {
  prototype: { require: (id: string) => unknown };
};
const originalRequire = Module.prototype.require;
Module.prototype.require = function (this: unknown, id: string) {
  if (id === '@aws-sdk/client-s3' || id === '@aws-sdk/s3-request-presigner') {
    try {
      return originalRequire.apply(this, [id]);
    } catch (error) {
      if ((error as { code?: string }).code === 'MODULE_NOT_FOUND') return {};
      throw error;
    }
  }
  return originalRequire.apply(this, [id]);
};

const requester = {
  id: 'user-1',
  email: 'admin@zone.test',
  role: Role.admin,
  name: 'Admin',
  tenantId: 'tenant-a',
};

describe('WhatsappInboxService com várias instâncias OZap', () => {
  it('lista leads de todas as instâncias e abre o chat na instância certa', async () => {
    const connections = [
      { instanceId: 11, openaiApiKey: null, ozapApiKey: 'cipher-11' },
      { instanceId: 22, openaiApiKey: null, ozapApiKey: 'cipher-22' },
    ];
    const links = [
      {
        instanceId: 11,
        chatId: '5511999990001@s.whatsapp.net',
        lastMessageAt: new Date('2026-12-15T12:00:00.000Z'),
        lead: { id: 'lead-1', nome: 'Ana', telefone: '(11) 99999-0001' },
      },
      {
        instanceId: 22,
        chatId: '5511988880002@s.whatsapp.net',
        lastMessageAt: new Date('2026-12-15T12:01:00.000Z'),
        lead: { id: 'lead-2', nome: 'Bia', telefone: '(11) 98888-0002' },
      },
    ];
    let listedInstances: number[] = [];
    let opened: { instanceId: number; apiKey: string } | null = null;

    const prisma = {
      tenantOzapConnection: {
        findMany: async () => connections,
      },
      leadOzapLink: {
        count: async () => links.length,
        findMany: async () => links,
        findFirst: async (args: { where: { chatId: { in: string[] } } }) => {
          const ids = args.where.chatId.in;
          return links.find((link) => ids.includes(link.chatId)) ?? null;
        },
      },
      lead: { findMany: async () => [] },
      user: { findMany: async () => [] },
      whatsappUserChatTag: { findMany: async () => [] },
      $transaction: async (ops: Promise<unknown>[]) => Promise.all(ops),
    };

    const { WhatsappInboxService } = (await import(
      './whatsapp-inbox.service'
    )) as { WhatsappInboxService: new (...args: never[]) => InboxService };
    const service = new WhatsappInboxService(
      prisma as never,
      {
        keyFromStored: (stored: string) => stored.replace('cipher-', 'key-'),
        listChats: async (instanceId: number) => {
          listedInstances.push(instanceId);
          return { chats: [], hasMore: false };
        },
        listMessages: async (params: { instanceId: number; apiKey: string }) => {
          opened = { instanceId: params.instanceId, apiKey: params.apiKey };
          return [];
        },
      } as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const listed = await service.listChats(requester);
    assert.deepEqual(
      listed.chats.map((chat) => chat.leadId).sort(),
      ['lead-1', 'lead-2'],
    );
    assert.deepEqual(listedInstances.sort(), [11, 22]);

    const messages = await service.listMessages(
      '5511988880002@s.whatsapp.net',
      requester,
    );
    assert.equal(messages.available, true);
    assert.deepEqual(opened, { instanceId: 22, apiKey: 'key-22' });
  });
});
