ALTER TABLE "financeiro_comissao_parcelas"
  ADD COLUMN IF NOT EXISTS "vencimento" TIMESTAMP(3);
