-- AUT-4904: last movements per article and site from before ACP.
CREATE TABLE "catalog_item_site_history" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "catalog_item_id" TEXT NOT NULL,
    "last_issue_date" DATE,
    "last_receipt_date" DATE,
    "first_receipt_date" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "catalog_item_site_history_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "catalog_item_site_history_tenant_id_site_id_catalog_item_id_key"
    ON "catalog_item_site_history"("tenant_id", "site_id", "catalog_item_id");
CREATE INDEX "catalog_item_site_history_tenant_id_catalog_item_id_idx"
    ON "catalog_item_site_history"("tenant_id", "catalog_item_id");

ALTER TABLE "catalog_item_site_history" ADD CONSTRAINT "catalog_item_site_history_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "catalog_item_site_history" ADD CONSTRAINT "catalog_item_site_history_tenant_id_site_id_fkey"
    FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "catalog_item_site_history" ADD CONSTRAINT "catalog_item_site_history_tenant_id_catalog_item_id_fkey"
    FOREIGN KEY ("tenant_id", "catalog_item_id") REFERENCES "catalog_items"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AUT-4904: quantity sold or used per article, site and month from before ACP.
CREATE TABLE "catalog_item_monthly_history" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "catalog_item_id" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "quantity" DECIMAL(10,3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "catalog_item_monthly_history_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "catalog_item_monthly_history_month_check"
        CHECK (EXTRACT(DAY FROM "month") = 1)
);

CREATE UNIQUE INDEX "catalog_item_monthly_history_tenant_id_site_id_catalog_item_key"
    ON "catalog_item_monthly_history"("tenant_id", "site_id", "catalog_item_id", "month");
CREATE INDEX "catalog_item_monthly_history_tenant_id_catalog_item_id_idx"
    ON "catalog_item_monthly_history"("tenant_id", "catalog_item_id");

ALTER TABLE "catalog_item_monthly_history" ADD CONSTRAINT "catalog_item_monthly_history_tenant_id_fkey"
    FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "catalog_item_monthly_history" ADD CONSTRAINT "catalog_item_monthly_history_tenant_id_site_id_fkey"
    FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "catalog_item_monthly_history" ADD CONSTRAINT "catalog_item_monthly_history_tenant_id_catalog_item_id_fkey"
    FOREIGN KEY ("tenant_id", "catalog_item_id") REFERENCES "catalog_items"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
