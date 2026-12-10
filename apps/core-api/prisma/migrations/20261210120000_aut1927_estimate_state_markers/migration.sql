-- AUT-1927: markers that let the workshop order list filter by the KVA state in the database.
ALTER TABLE "workshop_estimate_versions" ADD COLUMN "is_latest" BOOLEAN NOT NULL DEFAULT true;

UPDATE "workshop_estimate_versions" v
   SET "is_latest" = false
 WHERE EXISTS (
   SELECT 1 FROM "workshop_estimate_versions" n
    WHERE n."tenant_id" = v."tenant_id"
      AND n."estimate_id" = v."estimate_id"
      AND n."version" > v."version"
 );

CREATE INDEX "workshop_estimate_versions_tenant_id_is_latest_status_idx"
  ON "workshop_estimate_versions" ("tenant_id", "is_latest", "status");

ALTER TABLE "workshop_estimate_overruns" ADD COLUMN "is_open" BOOLEAN NOT NULL DEFAULT true;

-- Existing rows: open until the customer agreed. The next estimate read or line write settles it against the live total.
UPDATE "workshop_estimate_overruns"
   SET "is_open" = ("customer_reaction" IS DISTINCT FROM 'AGREED');
