-- AUT-2339: expand-only; remembers per (tenant, user) that the role-template widgets were offered.

CREATE TABLE "dashboard_widget_defaults_offers" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dashboard_widget_defaults_offers_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "dashboard_widget_defaults_offers_tenant_id_user_id_key"
  ON "dashboard_widget_defaults_offers" ("tenant_id", "user_id");

CREATE INDEX "dashboard_widget_defaults_offers_user_id_idx"
  ON "dashboard_widget_defaults_offers" ("user_id");

ALTER TABLE "dashboard_widget_defaults_offers"
  ADD CONSTRAINT "dashboard_widget_defaults_offers_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "dashboard_widget_defaults_offers"
  ADD CONSTRAINT "dashboard_widget_defaults_offers_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
