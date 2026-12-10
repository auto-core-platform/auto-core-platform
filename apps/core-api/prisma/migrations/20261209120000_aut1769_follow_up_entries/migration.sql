-- CreateEnum
CREATE TYPE "FollowUpSubjectType" AS ENUM ('GEWAEHRLEISTUNG_SALE');

-- CreateEnum
CREATE TYPE "FollowUpOutcome" AS ENUM ('REACHED', 'NO_ANSWER', 'APPOINTMENT_BOOKED', 'DECLINED');

-- CreateEnum
CREATE TYPE "FollowUpStatus" AS ENUM ('IN_PROGRESS', 'DONE');

-- CreateTable
CREATE TABLE "follow_up_entries" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "subject_type" "FollowUpSubjectType" NOT NULL,
    "vehicle_sale_id" TEXT,
    "outcome" "FollowUpOutcome" NOT NULL,
    "status" "FollowUpStatus" NOT NULL,
    "is_current" BOOLEAN NOT NULL DEFAULT true,
    "note" VARCHAR(500),
    "follow_up_on" DATE,
    "actor_member_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "follow_up_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "follow_up_entries_tenant_id_id_key" ON "follow_up_entries"("tenant_id", "id");

-- CreateIndex
CREATE INDEX "follow_up_entries_tenant_id_vehicle_sale_id_created_at_idx" ON "follow_up_entries"("tenant_id", "vehicle_sale_id", "created_at");

-- CreateIndex
CREATE INDEX "follow_up_entries_tenant_id_vehicle_sale_id_is_current_idx" ON "follow_up_entries"("tenant_id", "vehicle_sale_id", "is_current");

-- One current entry per subject; a concurrent second write fails instead of leaving two current entries.
CREATE UNIQUE INDEX "follow_up_entries_one_current_per_sale" ON "follow_up_entries"("tenant_id", "vehicle_sale_id") WHERE "is_current" = true;

-- AddForeignKey
ALTER TABLE "follow_up_entries" ADD CONSTRAINT "follow_up_entries_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "follow_up_entries" ADD CONSTRAINT "follow_up_entries_tenant_id_vehicle_sale_id_fkey" FOREIGN KEY ("tenant_id", "vehicle_sale_id") REFERENCES "vehicle_sales"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
-- Postgres 15 column-list ON DELETE SET NULL: tenant_id is NOT NULL and must stay (Prisma onDelete: SetNull cannot emit the column list; SQL is authoritative)
ALTER TABLE "follow_up_entries" ADD CONSTRAINT "follow_up_entries_tenant_id_actor_member_id_fkey" FOREIGN KEY ("tenant_id", "actor_member_id") REFERENCES "tenant_members"("tenant_id", "id") ON DELETE SET NULL ("actor_member_id") ON UPDATE CASCADE;
