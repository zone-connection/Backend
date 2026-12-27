ALTER TABLE "financeiro_comissao_parcelas"
  ADD COLUMN IF NOT EXISTS "semPrevisao" BOOLEAN NOT NULL DEFAULT false;
