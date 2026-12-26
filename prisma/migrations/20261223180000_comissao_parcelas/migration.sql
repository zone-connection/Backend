-- Parcelamento do recebimento da comissão da imobiliária.
CREATE TABLE IF NOT EXISTS "financeiro_comissao_parcelas" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "comissaoId" TEXT NOT NULL,
  "numero" INTEGER NOT NULL,
  "percentual" DECIMAL(7, 4) NOT NULL,
  "valor" DECIMAL(18, 2) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "financeiro_comissao_parcelas_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "financeiro_comissao_parcelas_comissaoId_numero_key"
  ON "financeiro_comissao_parcelas"("comissaoId", "numero");

CREATE INDEX IF NOT EXISTS "financeiro_comissao_parcelas_tenantId_idx"
  ON "financeiro_comissao_parcelas"("tenantId");

CREATE INDEX IF NOT EXISTS "financeiro_comissao_parcelas_comissaoId_idx"
  ON "financeiro_comissao_parcelas"("comissaoId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'financeiro_comissao_parcelas_tenantId_fkey'
  ) THEN
    ALTER TABLE "financeiro_comissao_parcelas"
      ADD CONSTRAINT "financeiro_comissao_parcelas_tenantId_fkey"
      FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'financeiro_comissao_parcelas_comissaoId_fkey'
  ) THEN
    ALTER TABLE "financeiro_comissao_parcelas"
      ADD CONSTRAINT "financeiro_comissao_parcelas_comissaoId_fkey"
      FOREIGN KEY ("comissaoId") REFERENCES "financeiro_comissoes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- Várias fatias do mesmo papel quando o recebimento é parcelado.
DROP INDEX IF EXISTS "financeiro_titulos_comissaoId_comissaoPapel_key";
CREATE UNIQUE INDEX IF NOT EXISTS "financeiro_titulos_comissaoId_comissaoPapel_parcela_key"
  ON "financeiro_titulos"("comissaoId", "comissaoPapel", "parcela");
