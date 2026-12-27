CREATE TABLE "tenant_meta_form_equipes" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "formId" TEXT NOT NULL,
    "formName" TEXT NOT NULL DEFAULT '',
    "equipeId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tenant_meta_form_equipes_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "tenant_meta_form_equipes_tenantId_formId_key" ON "tenant_meta_form_equipes"("tenantId", "formId");
CREATE INDEX "tenant_meta_form_equipes_tenantId_pageId_idx" ON "tenant_meta_form_equipes"("tenantId", "pageId");
CREATE INDEX "tenant_meta_form_equipes_equipeId_idx" ON "tenant_meta_form_equipes"("equipeId");

ALTER TABLE "tenant_meta_form_equipes"
  ADD CONSTRAINT "tenant_meta_form_equipes_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "tenants"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "tenant_meta_form_equipes"
  ADD CONSTRAINT "tenant_meta_form_equipes_equipeId_fkey"
  FOREIGN KEY ("equipeId") REFERENCES "equipes"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
