CREATE TABLE "tenant_discador_conexoes" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "dominio" TEXT NOT NULL,
  "token" TEXT NOT NULL,
  "campanhaId" TEXT NOT NULL,
  "pagina" INTEGER NOT NULL DEFAULT 1,
  "ativo" BOOLEAN NOT NULL DEFAULT true,
  "sincronizadoEm" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "tenant_discador_conexoes_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "tenant_discador_conexoes_tenantId_key" ON "tenant_discador_conexoes"("tenantId");

ALTER TABLE "tenant_discador_conexoes"
  ADD CONSTRAINT "tenant_discador_conexoes_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
