-- AUT-1199: TS-NNNNNN tyre set number, SCANNER measurement source, per-wheel damages.
ALTER TYPE "TyreMeasurementSource" ADD VALUE IF NOT EXISTS 'SCANNER';

ALTER TABLE "tyre_wheel_readings" ADD COLUMN "damages" TEXT[] DEFAULT ARRAY[]::TEXT[];

CREATE TABLE "tyre_set_sequences" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "current" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "tyre_set_sequences_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "tyre_set_sequences_tenant_id_key" ON "tyre_set_sequences"("tenant_id");

ALTER TABLE "tyre_set_sequences" ADD CONSTRAINT "tyre_set_sequences_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "tyre_sets" ADD COLUMN "number" TEXT;

-- Backfill in creation order per tenant.
UPDATE "tyre_sets" AS t
SET "number" = 'TS-' || LPAD(r.rn::text, 6, '0')
FROM (
    SELECT "id", ROW_NUMBER() OVER (PARTITION BY "tenant_id" ORDER BY "createdAt", "id") AS rn
    FROM "tyre_sets"
) AS r
WHERE t."id" = r."id";

INSERT INTO "tyre_set_sequences" ("id", "tenant_id", "current")
SELECT gen_random_uuid()::text, "tenant_id", COUNT(*)::int
FROM "tyre_sets"
GROUP BY "tenant_id";

ALTER TABLE "tyre_sets" ALTER COLUMN "number" SET NOT NULL;

CREATE UNIQUE INDEX "tyre_sets_tenant_id_number_key" ON "tyre_sets"("tenant_id", "number");
