ALTER TABLE "users" ADD COLUMN "codigo" TEXT;

WITH ranked AS (
  SELECT
    "id",
    'USR' || lpad(
      row_number() OVER (PARTITION BY "tenantId" ORDER BY "createdAt", "id")::text,
      2,
      '0'
    ) AS "codigo"
  FROM "users"
)
UPDATE "users" AS u
SET "codigo" = ranked."codigo"
FROM ranked
WHERE u."id" = ranked."id";

ALTER TABLE "users" ALTER COLUMN "codigo" SET NOT NULL;

CREATE UNIQUE INDEX "users_tenantId_codigo_key" ON "users"("tenantId", "codigo");
