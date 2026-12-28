CREATE TABLE IF NOT EXISTS "documentacao_participantes" (
  "id" TEXT NOT NULL,
  "documentacaoId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "papel" TEXT NOT NULL,
  "percentualVgv" DECIMAL(7, 4) NOT NULL,
  "principal" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "documentacao_participantes_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "documentacao_participantes_documentacaoId_userId_key"
  ON "documentacao_participantes"("documentacaoId", "userId");

CREATE INDEX IF NOT EXISTS "documentacao_participantes_userId_idx"
  ON "documentacao_participantes"("userId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'documentacao_participantes_documentacaoId_fkey'
  ) THEN
    ALTER TABLE "documentacao_participantes"
      ADD CONSTRAINT "documentacao_participantes_documentacaoId_fkey"
      FOREIGN KEY ("documentacaoId") REFERENCES "documentacoes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'documentacao_participantes_userId_fkey'
  ) THEN
    ALTER TABLE "documentacao_participantes"
      ADD CONSTRAINT "documentacao_participantes_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "financeiro_comissao_fatias" (
  "id" TEXT NOT NULL,
  "comissaoId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "papel" TEXT NOT NULL,
  "percentual" DECIMAL(7, 4) NOT NULL,
  "valor" DECIMAL(18, 2) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "financeiro_comissao_fatias_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "financeiro_comissao_fatias_comissaoId_userId_key"
  ON "financeiro_comissao_fatias"("comissaoId", "userId");

CREATE INDEX IF NOT EXISTS "financeiro_comissao_fatias_userId_idx"
  ON "financeiro_comissao_fatias"("userId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'financeiro_comissao_fatias_comissaoId_fkey'
  ) THEN
    ALTER TABLE "financeiro_comissao_fatias"
      ADD CONSTRAINT "financeiro_comissao_fatias_comissaoId_fkey"
      FOREIGN KEY ("comissaoId") REFERENCES "financeiro_comissoes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'financeiro_comissao_fatias_userId_fkey'
  ) THEN
    ALTER TABLE "financeiro_comissao_fatias"
      ADD CONSTRAINT "financeiro_comissao_fatias_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;
