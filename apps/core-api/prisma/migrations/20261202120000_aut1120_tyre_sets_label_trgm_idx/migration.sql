-- Expand-only: GIN trigram index on tyre_sets.label for global search (AUT-1120)
CREATE INDEX "tyre_sets_label_trgm_idx" ON "tyre_sets" USING GIN ("label" gin_trgm_ops);
