CREATE TABLE "workshop_check_in_addenda" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "check_in_id" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "zone_id" VARCHAR(32),
    "damage_type" VARCHAR(16),
    "photos_json" JSONB NOT NULL DEFAULT '[]',
    "created_by_user_id" TEXT,
    "created_by_name" VARCHAR(200) NOT NULL,
    "signed_by_name" VARCHAR(200),
    "signature_bucket" TEXT,
    "signature_key" TEXT,
    "signature_sha256" CHAR(64),
    "acknowledgement_version" VARCHAR(64),
    "acknowledgement_text" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "workshop_check_in_addenda_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "workshop_check_in_addenda_tenant_id_id_key" ON "workshop_check_in_addenda"("tenant_id", "id");
CREATE INDEX "workshop_check_in_addenda_tenant_id_idx" ON "workshop_check_in_addenda"("tenant_id");
CREATE INDEX "idx_workshop_check_in_addenda_check_in" ON "workshop_check_in_addenda"("tenant_id", "check_in_id");

ALTER TABLE "workshop_check_in_addenda" ADD CONSTRAINT "workshop_check_in_addenda_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "workshop_check_in_addenda" ADD CONSTRAINT "workshop_check_in_addenda_tenant_id_check_in_id_fkey" FOREIGN KEY ("tenant_id", "check_in_id") REFERENCES "workshop_check_ins"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
