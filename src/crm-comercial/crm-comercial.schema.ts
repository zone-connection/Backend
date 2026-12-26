import type { PrismaService } from '../prisma/prisma.service';

async function exec(prisma: PrismaService, sql: string) {
  await prisma.$executeRawUnsafe(sql);
}

async function ensureEnum(prisma: PrismaService, name: string, values: string[]) {
  const list = values.map((value) => `'${value}'`).join(', ');
  await exec(
    prisma,
    `DO $$ BEGIN
      CREATE TYPE "${name}" AS ENUM (${list});
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$`,
  );
}

/** Cria as tabelas do CRM Comercial quando a migration ainda não rodou. */
export async function ensureCrmComercialSchema(prisma: PrismaService) {
  await ensureEnum(prisma, 'ProspectPotencial', ['baixo', 'medio', 'alto']);
  await ensureEnum(prisma, 'ProspectStageKind', ['aberto', 'convertido', 'perdido']);
  await ensureEnum(prisma, 'ProspectActivityStatus', ['pendente', 'concluida', 'cancelada']);

  await exec(
    prisma,
    `CREATE TABLE IF NOT EXISTS "prospect_stages" (
      "id" TEXT NOT NULL,
      "nome" TEXT NOT NULL,
      "slug" TEXT NOT NULL,
      "ordem" INTEGER NOT NULL,
      "cor" TEXT NOT NULL DEFAULT '#079ED4',
      "kind" "ProspectStageKind" NOT NULL DEFAULT 'aberto',
      "ativo" BOOLEAN NOT NULL DEFAULT true,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "prospect_stages_pkey" PRIMARY KEY ("id")
    )`,
  );
  await exec(
    prisma,
    `CREATE TABLE IF NOT EXISTS "prospect_sources" (
      "id" TEXT NOT NULL,
      "nome" TEXT NOT NULL,
      "ativo" BOOLEAN NOT NULL DEFAULT true,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "prospect_sources_pkey" PRIMARY KEY ("id")
    )`,
  );
  await exec(
    prisma,
    `CREATE TABLE IF NOT EXISTS "prospect_loss_reasons" (
      "id" TEXT NOT NULL,
      "nome" TEXT NOT NULL,
      "ativo" BOOLEAN NOT NULL DEFAULT true,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "prospect_loss_reasons_pkey" PRIMARY KEY ("id")
    )`,
  );
  await exec(
    prisma,
    `CREATE TABLE IF NOT EXISTS "prospect_activity_types" (
      "id" TEXT NOT NULL,
      "nome" TEXT NOT NULL,
      "ativo" BOOLEAN NOT NULL DEFAULT true,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "prospect_activity_types_pkey" PRIMARY KEY ("id")
    )`,
  );
  await exec(
    prisma,
    `CREATE TABLE IF NOT EXISTS "prospect_objection_types" (
      "id" TEXT NOT NULL,
      "nome" TEXT NOT NULL,
      "ativo" BOOLEAN NOT NULL DEFAULT true,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "prospect_objection_types_pkey" PRIMARY KEY ("id")
    )`,
  );
  await exec(
    prisma,
    `CREATE TABLE IF NOT EXISTS "prospect_companies" (
      "id" TEXT NOT NULL,
      "nome" TEXT NOT NULL,
      "nomeNorm" TEXT NOT NULL,
      "cnpj" TEXT,
      "cnpjDigits" TEXT,
      "cidade" TEXT NOT NULL DEFAULT '',
      "estado" TEXT NOT NULL DEFAULT '',
      "site" TEXT NOT NULL DEFAULT '',
      "instagram" TEXT NOT NULL DEFAULT '',
      "qtdCorretores" INTEGER,
      "sistemaAtual" TEXT NOT NULL DEFAULT '',
      "sourceId" TEXT,
      "potencial" "ProspectPotencial" NOT NULL DEFAULT 'medio',
      "interesse" "ProspectPotencial" NOT NULL DEFAULT 'medio',
      "observacoes" TEXT NOT NULL DEFAULT '',
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "prospect_companies_pkey" PRIMARY KEY ("id")
    )`,
  );
  await exec(
    prisma,
    `CREATE TABLE IF NOT EXISTS "prospect_contacts" (
      "id" TEXT NOT NULL,
      "companyId" TEXT NOT NULL,
      "nome" TEXT NOT NULL,
      "cargo" TEXT NOT NULL DEFAULT '',
      "telefone" TEXT NOT NULL DEFAULT '',
      "whatsapp" TEXT NOT NULL DEFAULT '',
      "email" TEXT NOT NULL DEFAULT '',
      "observacoes" TEXT NOT NULL DEFAULT '',
      "principal" BOOLEAN NOT NULL DEFAULT false,
      "decisor" BOOLEAN NOT NULL DEFAULT false,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "prospect_contacts_pkey" PRIMARY KEY ("id")
    )`,
  );
  await exec(
    prisma,
    `CREATE TABLE IF NOT EXISTS "prospect_opportunities" (
      "id" TEXT NOT NULL,
      "companyId" TEXT NOT NULL,
      "stageId" TEXT NOT NULL,
      "responsavelId" TEXT,
      "lossReasonId" TEXT,
      "lossNote" TEXT NOT NULL DEFAULT '',
      "convertidaEm" TIMESTAMP(3),
      "tenantId" TEXT,
      "semProximaAcao" TEXT NOT NULL DEFAULT '',
      "ultimoContatoEm" TIMESTAMP(3),
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "prospect_opportunities_pkey" PRIMARY KEY ("id")
    )`,
  );
  await exec(
    prisma,
    `CREATE TABLE IF NOT EXISTS "prospect_interactions" (
      "id" TEXT NOT NULL,
      "companyId" TEXT NOT NULL,
      "contactId" TEXT,
      "autorId" TEXT,
      "tipo" TEXT NOT NULL,
      "descricao" TEXT NOT NULL,
      "ocorreuEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "prospect_interactions_pkey" PRIMARY KEY ("id")
    )`,
  );
  await exec(
    prisma,
    `CREATE TABLE IF NOT EXISTS "prospect_activities" (
      "id" TEXT NOT NULL,
      "companyId" TEXT NOT NULL,
      "contactId" TEXT,
      "typeId" TEXT NOT NULL,
      "responsavelId" TEXT,
      "titulo" TEXT NOT NULL,
      "descricao" TEXT NOT NULL DEFAULT '',
      "data" DATE NOT NULL,
      "horario" TEXT NOT NULL DEFAULT '',
      "status" "ProspectActivityStatus" NOT NULL DEFAULT 'pendente',
      "concluidaEm" TIMESTAMP(3),
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "prospect_activities_pkey" PRIMARY KEY ("id")
    )`,
  );
  await exec(
    prisma,
    `CREATE TABLE IF NOT EXISTS "prospect_objections" (
      "id" TEXT NOT NULL,
      "companyId" TEXT NOT NULL,
      "contactId" TEXT,
      "typeId" TEXT,
      "autorId" TEXT,
      "descricao" TEXT NOT NULL,
      "observacoes" TEXT NOT NULL DEFAULT '',
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "prospect_objections_pkey" PRIMARY KEY ("id")
    )`,
  );
  await exec(
    prisma,
    `CREATE TABLE IF NOT EXISTS "prospect_goals" (
      "id" TEXT NOT NULL,
      "periodo" TEXT NOT NULL,
      "prospectadas" INTEGER NOT NULL DEFAULT 0,
      "primeirosContatos" INTEGER NOT NULL DEFAULT 0,
      "demonstracoes" INTEGER NOT NULL DEFAULT 0,
      "propostas" INTEGER NOT NULL DEFAULT 0,
      "convertidos" INTEGER NOT NULL DEFAULT 0,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT "prospect_goals_pkey" PRIMARY KEY ("id")
    )`,
  );

  const indexes = [
    `CREATE UNIQUE INDEX IF NOT EXISTS "prospect_stages_slug_key" ON "prospect_stages"("slug")`,
    `CREATE INDEX IF NOT EXISTS "prospect_stages_ordem_idx" ON "prospect_stages"("ordem")`,
    `CREATE UNIQUE INDEX IF NOT EXISTS "prospect_sources_nome_key" ON "prospect_sources"("nome")`,
    `CREATE UNIQUE INDEX IF NOT EXISTS "prospect_loss_reasons_nome_key" ON "prospect_loss_reasons"("nome")`,
    `CREATE UNIQUE INDEX IF NOT EXISTS "prospect_activity_types_nome_key" ON "prospect_activity_types"("nome")`,
    `CREATE UNIQUE INDEX IF NOT EXISTS "prospect_objection_types_nome_key" ON "prospect_objection_types"("nome")`,
    `CREATE UNIQUE INDEX IF NOT EXISTS "prospect_companies_cnpjDigits_key" ON "prospect_companies"("cnpjDigits")`,
    `CREATE UNIQUE INDEX IF NOT EXISTS "prospect_companies_nomeNorm_cidade_key" ON "prospect_companies"("nomeNorm", "cidade")`,
    `CREATE INDEX IF NOT EXISTS "prospect_companies_potencial_idx" ON "prospect_companies"("potencial")`,
    `CREATE INDEX IF NOT EXISTS "prospect_companies_sourceId_idx" ON "prospect_companies"("sourceId")`,
    `CREATE INDEX IF NOT EXISTS "prospect_companies_cidade_idx" ON "prospect_companies"("cidade")`,
    `CREATE INDEX IF NOT EXISTS "prospect_contacts_companyId_idx" ON "prospect_contacts"("companyId")`,
    `CREATE UNIQUE INDEX IF NOT EXISTS "prospect_opportunities_companyId_key" ON "prospect_opportunities"("companyId")`,
    `CREATE INDEX IF NOT EXISTS "prospect_opportunities_stageId_idx" ON "prospect_opportunities"("stageId")`,
    `CREATE INDEX IF NOT EXISTS "prospect_opportunities_responsavelId_idx" ON "prospect_opportunities"("responsavelId")`,
    `CREATE INDEX IF NOT EXISTS "prospect_opportunities_convertidaEm_idx" ON "prospect_opportunities"("convertidaEm")`,
    `CREATE INDEX IF NOT EXISTS "prospect_interactions_companyId_ocorreuEm_idx" ON "prospect_interactions"("companyId", "ocorreuEm")`,
    `CREATE INDEX IF NOT EXISTS "prospect_interactions_tipo_ocorreuEm_idx" ON "prospect_interactions"("tipo", "ocorreuEm")`,
    `CREATE INDEX IF NOT EXISTS "prospect_activities_status_data_idx" ON "prospect_activities"("status", "data")`,
    `CREATE INDEX IF NOT EXISTS "prospect_activities_companyId_idx" ON "prospect_activities"("companyId")`,
    `CREATE INDEX IF NOT EXISTS "prospect_activities_responsavelId_idx" ON "prospect_activities"("responsavelId")`,
    `CREATE INDEX IF NOT EXISTS "prospect_objections_companyId_createdAt_idx" ON "prospect_objections"("companyId", "createdAt")`,
    `CREATE INDEX IF NOT EXISTS "prospect_objections_typeId_idx" ON "prospect_objections"("typeId")`,
    `CREATE UNIQUE INDEX IF NOT EXISTS "prospect_goals_periodo_key" ON "prospect_goals"("periodo")`,
  ];
  for (const sql of indexes) await exec(prisma, sql);

  const fks: Array<[string, string]> = [
    [
      'prospect_companies_sourceId_fkey',
      `ALTER TABLE "prospect_companies" ADD CONSTRAINT "prospect_companies_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "prospect_sources"("id") ON DELETE SET NULL ON UPDATE CASCADE`,
    ],
    [
      'prospect_contacts_companyId_fkey',
      `ALTER TABLE "prospect_contacts" ADD CONSTRAINT "prospect_contacts_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "prospect_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
    ],
    [
      'prospect_opportunities_companyId_fkey',
      `ALTER TABLE "prospect_opportunities" ADD CONSTRAINT "prospect_opportunities_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "prospect_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
    ],
    [
      'prospect_opportunities_stageId_fkey',
      `ALTER TABLE "prospect_opportunities" ADD CONSTRAINT "prospect_opportunities_stageId_fkey" FOREIGN KEY ("stageId") REFERENCES "prospect_stages"("id") ON DELETE RESTRICT ON UPDATE CASCADE`,
    ],
    [
      'prospect_opportunities_responsavelId_fkey',
      `ALTER TABLE "prospect_opportunities" ADD CONSTRAINT "prospect_opportunities_responsavelId_fkey" FOREIGN KEY ("responsavelId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE`,
    ],
    [
      'prospect_opportunities_lossReasonId_fkey',
      `ALTER TABLE "prospect_opportunities" ADD CONSTRAINT "prospect_opportunities_lossReasonId_fkey" FOREIGN KEY ("lossReasonId") REFERENCES "prospect_loss_reasons"("id") ON DELETE SET NULL ON UPDATE CASCADE`,
    ],
    [
      'prospect_interactions_companyId_fkey',
      `ALTER TABLE "prospect_interactions" ADD CONSTRAINT "prospect_interactions_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "prospect_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
    ],
    [
      'prospect_interactions_contactId_fkey',
      `ALTER TABLE "prospect_interactions" ADD CONSTRAINT "prospect_interactions_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "prospect_contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE`,
    ],
    [
      'prospect_interactions_autorId_fkey',
      `ALTER TABLE "prospect_interactions" ADD CONSTRAINT "prospect_interactions_autorId_fkey" FOREIGN KEY ("autorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE`,
    ],
    [
      'prospect_activities_companyId_fkey',
      `ALTER TABLE "prospect_activities" ADD CONSTRAINT "prospect_activities_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "prospect_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
    ],
    [
      'prospect_activities_contactId_fkey',
      `ALTER TABLE "prospect_activities" ADD CONSTRAINT "prospect_activities_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "prospect_contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE`,
    ],
    [
      'prospect_activities_typeId_fkey',
      `ALTER TABLE "prospect_activities" ADD CONSTRAINT "prospect_activities_typeId_fkey" FOREIGN KEY ("typeId") REFERENCES "prospect_activity_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE`,
    ],
    [
      'prospect_activities_responsavelId_fkey',
      `ALTER TABLE "prospect_activities" ADD CONSTRAINT "prospect_activities_responsavelId_fkey" FOREIGN KEY ("responsavelId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE`,
    ],
    [
      'prospect_objections_companyId_fkey',
      `ALTER TABLE "prospect_objections" ADD CONSTRAINT "prospect_objections_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "prospect_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE`,
    ],
    [
      'prospect_objections_contactId_fkey',
      `ALTER TABLE "prospect_objections" ADD CONSTRAINT "prospect_objections_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "prospect_contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE`,
    ],
    [
      'prospect_objections_typeId_fkey',
      `ALTER TABLE "prospect_objections" ADD CONSTRAINT "prospect_objections_typeId_fkey" FOREIGN KEY ("typeId") REFERENCES "prospect_objection_types"("id") ON DELETE SET NULL ON UPDATE CASCADE`,
    ],
    [
      'prospect_objections_autorId_fkey',
      `ALTER TABLE "prospect_objections" ADD CONSTRAINT "prospect_objections_autorId_fkey" FOREIGN KEY ("autorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE`,
    ],
  ];
  for (const [name, alter] of fks) {
    await exec(
      prisma,
      `DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = '${name}') THEN
          ${alter};
        END IF;
      END $$`,
    );
  }
}
