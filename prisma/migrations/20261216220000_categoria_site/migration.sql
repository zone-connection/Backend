CREATE TABLE "categorias_site" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "descricao" TEXT NOT NULL DEFAULT '',
    "icone" TEXT NOT NULL DEFAULT 'home',
    "capaUrl" TEXT,
    "capaPublicId" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "categorias_site_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "empreendimentos" ADD COLUMN "categoriaSiteId" TEXT;

CREATE UNIQUE INDEX "categorias_site_tenantId_slug_key" ON "categorias_site"("tenantId", "slug");
CREATE INDEX "categorias_site_tenantId_ativo_sortOrder_idx" ON "categorias_site"("tenantId", "ativo", "sortOrder");
CREATE INDEX "empreendimentos_categoriaSiteId_idx" ON "empreendimentos"("categoriaSiteId");

ALTER TABLE "categorias_site" ADD CONSTRAINT "categorias_site_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "empreendimentos" ADD CONSTRAINT "empreendimentos_categoriaSiteId_fkey" FOREIGN KEY ("categoriaSiteId") REFERENCES "categorias_site"("id") ON DELETE SET NULL ON UPDATE CASCADE;
