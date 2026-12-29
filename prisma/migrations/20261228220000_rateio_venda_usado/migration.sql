CREATE TABLE IF NOT EXISTS "venda_usado_participantes" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "vendaUsadoId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "papel" TEXT NOT NULL,
  "percentualVgv" DECIMAL(7, 4) NOT NULL,
  "principal" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "venda_usado_participantes_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "venda_usado_participantes_vendaUsadoId_userId_key"
  ON "venda_usado_participantes"("vendaUsadoId", "userId");

CREATE INDEX IF NOT EXISTS "venda_usado_participantes_tenantId_idx"
  ON "venda_usado_participantes"("tenantId");

CREATE INDEX IF NOT EXISTS "venda_usado_participantes_userId_idx"
  ON "venda_usado_participantes"("userId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'venda_usado_participantes_tenantId_fkey'
  ) THEN
    ALTER TABLE "venda_usado_participantes"
      ADD CONSTRAINT "venda_usado_participantes_tenantId_fkey"
      FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'venda_usado_participantes_vendaUsadoId_fkey'
  ) THEN
    ALTER TABLE "venda_usado_participantes"
      ADD CONSTRAINT "venda_usado_participantes_vendaUsadoId_fkey"
      FOREIGN KEY ("vendaUsadoId") REFERENCES "vendas_usado"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'venda_usado_participantes_userId_fkey'
  ) THEN
    ALTER TABLE "venda_usado_participantes"
      ADD CONSTRAINT "venda_usado_participantes_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
