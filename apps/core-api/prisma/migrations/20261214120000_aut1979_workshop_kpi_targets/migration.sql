-- AUT-1979: per-site target values (utilisation, productivity) for the workshop KPI report traffic light.

CREATE TABLE "workshop_kpi_targets" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "utilisation_target_percent" DECIMAL(5,2),
    "productivity_target_percent" DECIMAL(5,2),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "workshop_kpi_targets_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "workshop_kpi_targets_tenant_id_site_id_key"
  ON "workshop_kpi_targets"("tenant_id", "site_id");
CREATE INDEX "workshop_kpi_targets_tenant_id_idx"
  ON "workshop_kpi_targets"("tenant_id");

ALTER TABLE "workshop_kpi_targets"
  ADD CONSTRAINT "workshop_kpi_targets_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "workshop_kpi_targets"
  ADD CONSTRAINT "workshop_kpi_targets_tenant_id_site_id_fkey"
  FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
