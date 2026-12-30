-- Formulários Lead Ads destinados ao Recrutamento do RH.
CREATE TABLE "tenant_meta_rh_forms" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "formId" TEXT NOT NULL,
    "formName" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tenant_meta_rh_forms_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "tenant_meta_rh_forms_tenantId_formId_key" ON "tenant_meta_rh_forms"("tenantId", "formId");
CREATE INDEX "tenant_meta_rh_forms_tenantId_pageId_idx" ON "tenant_meta_rh_forms"("tenantId", "pageId");

ALTER TABLE "tenant_meta_rh_forms"
  ADD CONSTRAINT "tenant_meta_rh_forms_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "tenants"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "rh_candidatos"
  ADD COLUMN "origem" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "campanhaNome" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "formId" TEXT,
  ADD COLUMN "formNome" TEXT NOT NULL DEFAULT '';

CREATE INDEX "rh_candidatos_formId_idx" ON "rh_candidatos"("formId");

CREATE TABLE "rh_candidato_meta_links" (
    "id" TEXT NOT NULL,
    "candidatoId" TEXT NOT NULL,
    "leadgenId" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "formId" TEXT,
    "formName" TEXT,
    "campaignId" TEXT,
    "campaignName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rh_candidato_meta_links_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "rh_candidato_meta_links_leadgenId_key" ON "rh_candidato_meta_links"("leadgenId");
CREATE INDEX "rh_candidato_meta_links_candidatoId_idx" ON "rh_candidato_meta_links"("candidatoId");

ALTER TABLE "rh_candidato_meta_links"
  ADD CONSTRAINT "rh_candidato_meta_links_candidatoId_fkey"
  FOREIGN KEY ("candidatoId") REFERENCES "rh_candidatos"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
