ALTER TABLE "imoveis" ADD COLUMN "visivelNoSite" BOOLEAN NOT NULL DEFAULT false;

UPDATE "imoveis" AS i
SET "visivelNoSite" = true
FROM "empreendimentos" AS e
WHERE i."empreendimentoId" = e.id
  AND e."externalKey" LIKE 'captacao-imovel-%'
  AND e."visivelNoSite" = true;
