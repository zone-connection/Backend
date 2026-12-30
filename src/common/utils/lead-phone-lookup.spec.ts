import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findLeadsByPhoneDigits } from './lead-phone-lookup';

describe('findLeadsByPhoneDigits', () => {
  it('acha o lead da base fria mesmo com o telefone sem máscara', async () => {
    const db = {
      lead: {
        findMany: async () => [
          { id: 'frio-1', telefone: '81989015573' },
          { id: 'outro', telefone: '(81) 98888-0000' },
        ],
      },
    };
    const rows = await findLeadsByPhoneDigits<{ id: string; telefone: string }>(
      db,
      {
        tenantId: 'tenant-1',
        phone: '(81) 98901-5573',
        select: { id: true, telefone: true },
      },
    );
    assert.deepEqual(
      rows.map((row) => row.id),
      ['frio-1'],
    );
  });

  it('não mistura números diferentes', async () => {
    const db = {
      lead: {
        findMany: async () => [{ id: 'a', telefone: '81989015573' }],
      },
    };
    const rows = await findLeadsByPhoneDigits(db, {
      tenantId: 'tenant-1',
      phone: '(81) 98888-0000',
    });
    assert.equal(rows.length, 0);
  });

  it('encontra o telefone sem máscara mesmo quando o banco filtra por trecho', async () => {
    const gravados = [
      { id: 'frio-1', telefone: '81989015573' },
      { id: 'outro', telefone: '(81) 98888-0000' },
    ];
    const db = {
      lead: {
        findMany: async (args: {
          where: { OR?: Array<{ telefone: { contains: string } }> };
        }) => {
          const needles = (args.where.OR ?? []).map(
            (item) => item.telefone.contains,
          );
          return gravados.filter((row) =>
            needles.some((needle) => row.telefone.includes(needle)),
          );
        },
      },
    };
    const rows = await findLeadsByPhoneDigits<{ id: string; telefone: string }>(
      db,
      {
        tenantId: 'tenant-1',
        phone: '(81) 98901-5573',
        select: { id: true, telefone: true },
      },
    );
    assert.deepEqual(
      rows.map((row) => row.id),
      ['frio-1'],
    );
  });
});
