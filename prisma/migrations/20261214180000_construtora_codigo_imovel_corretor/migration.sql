ALTER TABLE "construtoras" ADD COLUMN "codigo" TEXT;

WITH ranked AS (
  SELECT id, row_number() OVER (PARTITION BY "tenantId" ORDER BY "createdAt", id) AS n
  FROM "construtoras"
)
UPDATE "construtoras" AS c
SET "codigo" = 'CST' || lpad(r.n::text, 2, '0')
FROM ranked AS r
WHERE c.id = r.id;

ALTER TABLE "construtoras" ALTER COLUMN "codigo" SET NOT NULL;

CREATE UNIQUE INDEX "construtoras_tenantId_codigo_key" ON "construtoras"("tenantId", "codigo");

ALTER TABLE "empreendimentos" ADD COLUMN "corretorId" TEXT;

ALTER TABLE "empreendimentos"
ADD CONSTRAINT "empreendimentos_corretorId_fkey"
FOREIGN KEY ("corretorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "empreendimentos_corretorId_idx" ON "empreendimentos"("corretorId");
