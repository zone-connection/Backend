-- CRM Comercial interno da Zone Connection. Sem vínculo com leads de tenant.

CREATE TYPE "ProspectPotencial" AS ENUM ('baixo', 'medio', 'alto');
CREATE TYPE "ProspectStageKind" AS ENUM ('aberto', 'convertido', 'perdido');
CREATE TYPE "ProspectActivityStatus" AS ENUM ('pendente', 'concluida', 'cancelada');

CREATE TABLE "prospect_stages" (
    "id" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "ordem" INTEGER NOT NULL,
    "cor" TEXT NOT NULL DEFAULT '#079ED4',
    "kind" "ProspectStageKind" NOT NULL DEFAULT 'aberto',
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "prospect_stages_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "prospect_sources" (
    "id" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "prospect_sources_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "prospect_loss_reasons" (
    "id" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "prospect_loss_reasons_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "prospect_activity_types" (
    "id" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "prospect_activity_types_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "prospect_objection_types" (
    "id" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "prospect_objection_types_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "prospect_companies" (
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
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "prospect_companies_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "prospect_contacts" (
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
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "prospect_contacts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "prospect_opportunities" (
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
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "prospect_opportunities_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "prospect_interactions" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "contactId" TEXT,
    "autorId" TEXT,
    "tipo" TEXT NOT NULL,
    "descricao" TEXT NOT NULL,
    "ocorreuEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "prospect_interactions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "prospect_activities" (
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
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "prospect_activities_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "prospect_objections" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "contactId" TEXT,
    "typeId" TEXT,
    "autorId" TEXT,
    "descricao" TEXT NOT NULL,
    "observacoes" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "prospect_objections_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "prospect_goals" (
    "id" TEXT NOT NULL,
    "periodo" TEXT NOT NULL,
    "prospectadas" INTEGER NOT NULL DEFAULT 0,
    "primeirosContatos" INTEGER NOT NULL DEFAULT 0,
    "demonstracoes" INTEGER NOT NULL DEFAULT 0,
    "propostas" INTEGER NOT NULL DEFAULT 0,
    "convertidos" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "prospect_goals_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "prospect_stages_slug_key" ON "prospect_stages"("slug");
CREATE INDEX "prospect_stages_ordem_idx" ON "prospect_stages"("ordem");
CREATE UNIQUE INDEX "prospect_sources_nome_key" ON "prospect_sources"("nome");
CREATE UNIQUE INDEX "prospect_loss_reasons_nome_key" ON "prospect_loss_reasons"("nome");
CREATE UNIQUE INDEX "prospect_activity_types_nome_key" ON "prospect_activity_types"("nome");
CREATE UNIQUE INDEX "prospect_objection_types_nome_key" ON "prospect_objection_types"("nome");
CREATE UNIQUE INDEX "prospect_companies_cnpjDigits_key" ON "prospect_companies"("cnpjDigits");
CREATE UNIQUE INDEX "prospect_companies_nomeNorm_cidade_key" ON "prospect_companies"("nomeNorm", "cidade");
CREATE INDEX "prospect_companies_potencial_idx" ON "prospect_companies"("potencial");
CREATE INDEX "prospect_companies_sourceId_idx" ON "prospect_companies"("sourceId");
CREATE INDEX "prospect_companies_cidade_idx" ON "prospect_companies"("cidade");
CREATE INDEX "prospect_contacts_companyId_idx" ON "prospect_contacts"("companyId");
CREATE UNIQUE INDEX "prospect_opportunities_companyId_key" ON "prospect_opportunities"("companyId");
CREATE INDEX "prospect_opportunities_stageId_idx" ON "prospect_opportunities"("stageId");
CREATE INDEX "prospect_opportunities_responsavelId_idx" ON "prospect_opportunities"("responsavelId");
CREATE INDEX "prospect_opportunities_convertidaEm_idx" ON "prospect_opportunities"("convertidaEm");
CREATE INDEX "prospect_interactions_companyId_ocorreuEm_idx" ON "prospect_interactions"("companyId", "ocorreuEm");
CREATE INDEX "prospect_interactions_tipo_ocorreuEm_idx" ON "prospect_interactions"("tipo", "ocorreuEm");
CREATE INDEX "prospect_activities_status_data_idx" ON "prospect_activities"("status", "data");
CREATE INDEX "prospect_activities_companyId_idx" ON "prospect_activities"("companyId");
CREATE INDEX "prospect_activities_responsavelId_idx" ON "prospect_activities"("responsavelId");
CREATE INDEX "prospect_objections_companyId_createdAt_idx" ON "prospect_objections"("companyId", "createdAt");
CREATE INDEX "prospect_objections_typeId_idx" ON "prospect_objections"("typeId");
CREATE UNIQUE INDEX "prospect_goals_periodo_key" ON "prospect_goals"("periodo");

ALTER TABLE "prospect_companies" ADD CONSTRAINT "prospect_companies_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "prospect_sources"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "prospect_contacts" ADD CONSTRAINT "prospect_contacts_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "prospect_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "prospect_opportunities" ADD CONSTRAINT "prospect_opportunities_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "prospect_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "prospect_opportunities" ADD CONSTRAINT "prospect_opportunities_stageId_fkey" FOREIGN KEY ("stageId") REFERENCES "prospect_stages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "prospect_opportunities" ADD CONSTRAINT "prospect_opportunities_responsavelId_fkey" FOREIGN KEY ("responsavelId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "prospect_opportunities" ADD CONSTRAINT "prospect_opportunities_lossReasonId_fkey" FOREIGN KEY ("lossReasonId") REFERENCES "prospect_loss_reasons"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "prospect_interactions" ADD CONSTRAINT "prospect_interactions_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "prospect_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "prospect_interactions" ADD CONSTRAINT "prospect_interactions_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "prospect_contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "prospect_interactions" ADD CONSTRAINT "prospect_interactions_autorId_fkey" FOREIGN KEY ("autorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "prospect_activities" ADD CONSTRAINT "prospect_activities_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "prospect_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "prospect_activities" ADD CONSTRAINT "prospect_activities_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "prospect_contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "prospect_activities" ADD CONSTRAINT "prospect_activities_typeId_fkey" FOREIGN KEY ("typeId") REFERENCES "prospect_activity_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "prospect_activities" ADD CONSTRAINT "prospect_activities_responsavelId_fkey" FOREIGN KEY ("responsavelId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "prospect_objections" ADD CONSTRAINT "prospect_objections_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "prospect_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "prospect_objections" ADD CONSTRAINT "prospect_objections_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "prospect_contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "prospect_objections" ADD CONSTRAINT "prospect_objections_typeId_fkey" FOREIGN KEY ("typeId") REFERENCES "prospect_objection_types"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "prospect_objections" ADD CONSTRAINT "prospect_objections_autorId_fkey" FOREIGN KEY ("autorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
