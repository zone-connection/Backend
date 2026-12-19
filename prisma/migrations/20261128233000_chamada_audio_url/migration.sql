ALTER TABLE "integracao_chamadas"
  ADD COLUMN IF NOT EXISTS "audioUrl" TEXT NOT NULL DEFAULT '';
