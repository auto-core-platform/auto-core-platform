-- AUT-4917: an assignment may be bound to one site; NULL means every site of the member, as before.
ALTER TABLE "tenant_member_role_assignments" ADD COLUMN "site_id" TEXT;

DROP INDEX "tenant_member_role_assignments_tenant_id_member_id_role_id_key";

-- NULLS NOT DISTINCT keeps at most one assignment without a site per member and role.
CREATE UNIQUE INDEX "tenant_member_role_assignments_tenant_id_member_id_role_id__key"
ON "tenant_member_role_assignments" ("tenant_id", "member_id", "role_id", "site_id") NULLS NOT DISTINCT;

CREATE INDEX "tenant_member_role_assignments_tenant_id_site_id_idx" ON "tenant_member_role_assignments"("tenant_id", "site_id");

-- Composite: a foreign tenant's site cannot be referenced. Cascade, never SET NULL.
ALTER TABLE "tenant_member_role_assignments" ADD CONSTRAINT "tenant_member_role_assignments_tenant_id_site_id_fkey" FOREIGN KEY ("tenant_id", "site_id") REFERENCES "sites"("tenant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
