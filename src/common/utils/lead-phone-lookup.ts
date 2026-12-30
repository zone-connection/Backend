import type { Prisma } from '@prisma/client';
import { phoneContainsNeedles, sameLeadPhone } from './phone';

type LeadPhoneRow = { telefone: string };

type LeadPhoneClient = {
  lead: {
    findMany: (args: {
      where: Prisma.LeadWhereInput;
      select?: Prisma.LeadSelect;
      orderBy?:
        | Prisma.LeadOrderByWithRelationInput
        | Prisma.LeadOrderByWithRelationInput[];
    }) => Promise<LeadPhoneRow[]>;
  };
};

/** Leads do tenant cujo telefone é o mesmo número, mesmo com outra máscara. */
export async function findLeadsByPhoneDigits<T extends LeadPhoneRow>(
  db: LeadPhoneClient,
  params: {
    tenantId: string;
    phone: string;
    where?: Prisma.LeadWhereInput;
    select?: Prisma.LeadSelect;
    orderBy?:
      | Prisma.LeadOrderByWithRelationInput
      | Prisma.LeadOrderByWithRelationInput[];
  },
): Promise<T[]> {
  const needles = phoneContainsNeedles(params.phone);
  if (needles.length === 0) return [];
  const rows = (await db.lead.findMany({
    where: {
      tenantId: params.tenantId,
      ...params.where,
      OR: needles.map((needle) => ({ telefone: { contains: needle } })),
    },
    ...(params.select ? { select: params.select } : {}),
    ...(params.orderBy ? { orderBy: params.orderBy } : {}),
  })) as T[];
  return rows.filter((row) => sameLeadPhone(row.telefone, params.phone));
}
