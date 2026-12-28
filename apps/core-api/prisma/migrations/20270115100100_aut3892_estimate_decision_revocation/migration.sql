-- AUT-3892: staff can withdraw a recorded estimate decision. The old row stays, marked as revoked.
ALTER TABLE "workshop_estimate_approvals"
  ADD COLUMN "revoked_at" TIMESTAMP(3),
  ADD COLUMN "revoked_by_user_id" TEXT,
  ADD COLUMN "revoke_reason" VARCHAR(500),
  ADD COLUMN "revoked_by_customer" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "workshop_estimate_approvals"
  ADD CONSTRAINT "workshop_estimate_approvals_revoked_by_user_id_fkey"
  FOREIGN KEY ("revoked_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

DROP INDEX "wea_tenant_version_uq";

CREATE UNIQUE INDEX "wea_tenant_version_active_uq"
  ON "workshop_estimate_approvals"("tenant_id", "workshop_estimate_version_id")
  WHERE "revoked_at" IS NULL;

CREATE INDEX "wea_tenant_version_idx"
  ON "workshop_estimate_approvals"("tenant_id", "workshop_estimate_version_id");
