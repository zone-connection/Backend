CREATE TABLE "meta_recorrencias" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "escopo" "MetaEscopo" NOT NULL,
  "corretorId" TEXT,
  "gerenteId" TEXT,
  "criadorId" TEXT NOT NULL,
  "origem" "MetaOrigem" NOT NULL,
  "tipo" "MetaTipo" NOT NULL,
  "periodo" "MetaPeriodo" NOT NULL,
  "valor" DECIMAL(14, 2) NOT NULL,
  "ativa" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "meta_recorrencias_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "metas" ADD COLUMN "recorrenciaId" TEXT;

CREATE INDEX "meta_recorrencias_tenantId_ativa_idx" ON "meta_recorrencias"("tenantId", "ativa");
CREATE INDEX "metas_recorrenciaId_inicio_idx" ON "metas"("recorrenciaId", "inicio");

ALTER TABLE "meta_recorrencias"
  ADD CONSTRAINT "meta_recorrencias_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "meta_recorrencias"
  ADD CONSTRAINT "meta_recorrencias_corretorId_fkey"
  FOREIGN KEY ("corretorId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "meta_recorrencias"
  ADD CONSTRAINT "meta_recorrencias_gerenteId_fkey"
  FOREIGN KEY ("gerenteId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "meta_recorrencias"
  ADD CONSTRAINT "meta_recorrencias_criadorId_fkey"
  FOREIGN KEY ("criadorId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "metas"
  ADD CONSTRAINT "metas_recorrenciaId_fkey"
  FOREIGN KEY ("recorrenciaId") REFERENCES "meta_recorrencias"("id") ON DELETE SET NULL ON UPDATE CASCADE;
