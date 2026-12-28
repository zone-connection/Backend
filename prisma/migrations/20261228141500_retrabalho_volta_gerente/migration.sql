ALTER TABLE "funis"
  ADD COLUMN IF NOT EXISTS "atrasoLiberacaoVoltaGerente" BOOLEAN NOT NULL DEFAULT false;
