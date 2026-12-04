-- AUT-959: additive B-tree index for the ADR-0035 workshop estimate cursor sort (sent_at, id tiebreaker).

CREATE INDEX IF NOT EXISTS "workshop_estimate_versions_tenant_id_sent_at_id_idx"
  ON "workshop_estimate_versions" ("tenant_id", "sent_at", "id");
