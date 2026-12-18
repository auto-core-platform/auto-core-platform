-- AUT-2740: marks demo memberships whose Firebase account the demo cleanup disabled (expand-only).
ALTER TABLE "tenant_members" ADD COLUMN "demo_cleanup_disabled_at" TIMESTAMPTZ;
