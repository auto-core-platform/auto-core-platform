-- AUT-1256: expand-only migration for server-side dashboard widgets per (tenant, user).

CREATE TABLE "dashboard_widgets" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "source_key" VARCHAR(64) NOT NULL,
    "source_label" VARCHAR(120) NOT NULL,
    "href" VARCHAR(2000) NOT NULL,
    "display_type" VARCHAR(16) NOT NULL,
    "group_by_field" VARCHAR(64),
    "metric_calculation" VARCHAR(16),
    "metric_field" VARCHAR(64),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dashboard_widgets_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "dashboard_widget_imports" (
    "tenant_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "imported_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dashboard_widget_imports_pkey" PRIMARY KEY ("tenant_id", "user_id")
);

CREATE INDEX "dashboard_widgets_tenant_id_user_id_createdAt_idx"
  ON "dashboard_widgets" ("tenant_id", "user_id", "createdAt");

CREATE INDEX "dashboard_widgets_user_id_idx"
  ON "dashboard_widgets" ("user_id");

CREATE INDEX "dashboard_widget_imports_user_id_idx"
  ON "dashboard_widget_imports" ("user_id");

ALTER TABLE "dashboard_widgets"
  ADD CONSTRAINT "dashboard_widgets_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "dashboard_widgets"
  ADD CONSTRAINT "dashboard_widgets_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "dashboard_widget_imports"
  ADD CONSTRAINT "dashboard_widget_imports_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "dashboard_widget_imports"
  ADD CONSTRAINT "dashboard_widget_imports_user_id_fkey"
  FOREIGN KEY ("user_id") REFERENCES "users"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
