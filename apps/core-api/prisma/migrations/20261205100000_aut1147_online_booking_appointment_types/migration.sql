-- AUT-1147 (ADR-0041): online_booking flag (default OFF), appointment types, per-site public slug.

ALTER TABLE "tenants" ADD COLUMN "online_booking_enabled" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "workshop_appointment_types" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "default_duration_minutes" INTEGER NOT NULL,
    "is_online_bookable" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "seed_key" VARCHAR(32),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "workshop_appointment_types_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "workshop_appointment_types_duration_check"
      CHECK ("default_duration_minutes" > 0 AND "default_duration_minutes" <= 600)
);

CREATE UNIQUE INDEX "workshop_appointment_types_tenant_id_id_key"
  ON "workshop_appointment_types"("tenant_id", "id");
CREATE UNIQUE INDEX "workshop_appointment_types_tenant_id_name_key"
  ON "workshop_appointment_types"("tenant_id", "name");
-- Names are unique per tenant regardless of case (the service pre-checks case-insensitively).
CREATE UNIQUE INDEX "workshop_appointment_types_tenant_id_lower_name_key"
  ON "workshop_appointment_types"("tenant_id", lower("name"));
CREATE INDEX "workshop_appointment_types_tenant_id_is_active_sort_order_idx"
  ON "workshop_appointment_types"("tenant_id", "is_active", "sort_order");

ALTER TABLE "workshop_appointment_types"
  ADD CONSTRAINT "workshop_appointment_types_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "workshop_online_booking_settings" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "site_id" TEXT NOT NULL,
    "public_slug" VARCHAR(48) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "workshop_online_booking_settings_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "workshop_online_booking_settings_tenant_id_public_slug_key"
  ON "workshop_online_booking_settings"("tenant_id", "public_slug");
-- The slug is the public path segment, so it is unique across all tenants (ADR-0041 §3).
CREATE UNIQUE INDEX "workshop_online_booking_settings_public_slug_global_key"
  ON "workshop_online_booking_settings"("public_slug");
CREATE UNIQUE INDEX "workshop_online_booking_settings_tenant_id_site_id_key"
  ON "workshop_online_booking_settings"("tenant_id", "site_id");
CREATE INDEX "workshop_online_booking_settings_tenant_id_idx"
  ON "workshop_online_booking_settings"("tenant_id");

ALTER TABLE "workshop_online_booking_settings"
  ADD CONSTRAINT "workshop_online_booking_settings_tenant_id_fkey"
  FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "workshop_online_booking_settings"
  ADD CONSTRAINT "workshop_online_booking_settings_tenant_id_site_id_fkey"
  FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
