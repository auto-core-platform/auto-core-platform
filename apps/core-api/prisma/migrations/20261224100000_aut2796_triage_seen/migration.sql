-- AUT-2796: supervision triage hints marked as seen.
CREATE TABLE "supervision_triage_acks" (
  "id" TEXT NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "entity_id" TEXT NOT NULL,
  "state_key" TEXT NOT NULL,
  "acknowledged_by_user_id" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "supervision_triage_acks_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "supervision_triage_acks_tenant_id_id_key" ON "supervision_triage_acks"("tenant_id", "id");
CREATE UNIQUE INDEX "supervision_triage_acks_tenant_id_kind_entity_id_state_key_key" ON "supervision_triage_acks"("tenant_id", "kind", "entity_id", "state_key");

ALTER TABLE "supervision_triage_acks"
  ADD CONSTRAINT "supervision_triage_acks_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
