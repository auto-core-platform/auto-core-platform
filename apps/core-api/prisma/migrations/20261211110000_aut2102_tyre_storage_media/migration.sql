-- AUT-2102: wheel photos taken while storing a tyre set at the counter (no work order). Expand-only.
CREATE TABLE "tyre_storage_media" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "uploaded_by_user_id" TEXT,
    "storage_bucket" TEXT NOT NULL,
    "storage_key" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tyre_storage_media_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "tyre_wheel_readings" ADD COLUMN "storage_media_id" TEXT;

CREATE UNIQUE INDEX "tyre_storage_media_tenant_id_id_key" ON "tyre_storage_media"("tenant_id", "id");
CREATE INDEX "tyre_storage_media_tenant_id_site_id_createdAt_idx" ON "tyre_storage_media"("tenant_id", "site_id", "createdAt");
CREATE UNIQUE INDEX "tyre_wheel_readings_tenant_id_storage_media_id_key" ON "tyre_wheel_readings"("tenant_id", "storage_media_id");

ALTER TABLE "tyre_storage_media" ADD CONSTRAINT "tyre_storage_media_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tyre_storage_media" ADD CONSTRAINT "tyre_storage_media_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE "tyre_wheel_readings" ADD CONSTRAINT "tyre_wheel_readings_tenant_id_storage_media_id_fkey" FOREIGN KEY ("tenant_id", "storage_media_id") REFERENCES "tyre_storage_media"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;
