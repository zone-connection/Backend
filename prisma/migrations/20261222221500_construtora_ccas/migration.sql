ALTER TABLE "construtoras" ADD COLUMN "ccas" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

UPDATE "construtoras"
SET "ccas" = ARRAY["cca"]
WHERE "cca" IS NOT NULL AND btrim("cca") <> '';
