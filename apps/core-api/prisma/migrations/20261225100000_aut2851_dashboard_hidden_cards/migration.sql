-- AUT-2851: expand-only; the fixed dashboard cards a user has hidden, per (tenant, user).

CREATE TABLE "dashboard_hidden_cards" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "card_keys" TEXT[],
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dashboard_hidden_cards_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "dashboard_hidden_cards_tenant_id_user_id_key"
  ON "dashboard_hidden_cards" ("tenant_id", "user_id");

CREATE INDEX "dashboard_hidden_cards_user_id_idx"
  ON "dashboard_hidden_cards" ("user_id");

ALTER TABLE "dashboard_hidden_cards"
  ADD CONSTRAINT "dashboard_hidden_cards_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "dashboard_hidden_cards"
  ADD CONSTRAINT "dashboard_hidden_cards_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
