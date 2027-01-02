-- AUT-4919: which ready-made role a custom role was copied from. Additive; existing roles keep NULL.
ALTER TABLE "tenant_roles" ADD COLUMN "template_key" TEXT;
ALTER TABLE "tenant_roles" ADD COLUMN "template_permission_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
