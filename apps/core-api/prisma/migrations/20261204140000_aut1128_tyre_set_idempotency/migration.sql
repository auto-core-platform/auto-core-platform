-- AUT-1128: idempotent one-transaction tyre set creation (additive, nullable, no backfill)
ALTER TABLE "tyre_sets" ADD COLUMN "idempotency_key" VARCHAR(128),
ADD COLUMN "request_hash" CHAR(64);

CREATE UNIQUE INDEX "tyre_sets_tenant_user_idempotency_key" ON "tyre_sets"("tenant_id", "created_by_user_id", "idempotency_key");
