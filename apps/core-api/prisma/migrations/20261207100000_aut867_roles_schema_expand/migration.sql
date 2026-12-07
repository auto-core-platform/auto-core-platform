-- AUT-867 / ADR-0034 rollout 2: expand only. Authorization still reads the legacy role.

-- AlterTable
ALTER TABLE "tenant_members" ADD COLUMN "authorization_version" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "is_demo" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "is_owner" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "tenants" ADD COLUMN "roles_shadow_backfilled_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "tenant_roles" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "permission_ids" TEXT[],
    "system_key" TEXT,
    "ui_profile" TEXT NOT NULL DEFAULT 'STANDARD',
    "version" INTEGER NOT NULL DEFAULT 1,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "tenant_roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_member_role_assignments" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "member_id" TEXT NOT NULL,
    "role_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "tenant_member_role_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "tenant_roles_tenant_id_idx" ON "tenant_roles"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_roles_tenant_id_id_key" ON "tenant_roles"("tenant_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_roles_tenant_id_system_key_key" ON "tenant_roles"("tenant_id", "system_key");

-- CreateIndex
CREATE INDEX "tenant_member_role_assignments_tenant_id_role_id_idx" ON "tenant_member_role_assignments"("tenant_id", "role_id");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_member_role_assignments_tenant_id_member_id_role_id_key" ON "tenant_member_role_assignments"("tenant_id", "member_id", "role_id");

-- AddForeignKey
ALTER TABLE "tenant_roles" ADD CONSTRAINT "tenant_roles_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_member_role_assignments" ADD CONSTRAINT "tenant_member_role_assignments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_member_role_assignments" ADD CONSTRAINT "tenant_member_role_assignments_tenant_id_member_id_fkey" FOREIGN KEY ("tenant_id", "member_id") REFERENCES "tenant_members"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_member_role_assignments" ADD CONSTRAINT "tenant_member_role_assignments_tenant_id_role_id_fkey" FOREIGN KEY ("tenant_id", "role_id") REFERENCES "tenant_roles"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
