-- AUT-1830: vendor switchboard phone and contact persons (additive).
-- Rollback:
--   ALTER TABLE "vendors" DROP COLUMN "contacts";
--   ALTER TABLE "vendors" DROP COLUMN "phone";
ALTER TABLE "vendors" ADD COLUMN "phone" TEXT;
ALTER TABLE "vendors" ADD COLUMN "contacts" JSONB NOT NULL DEFAULT '[]';
