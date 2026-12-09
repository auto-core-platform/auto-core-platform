-- AUT-1835: additive; every existing supplier stays active.
ALTER TABLE "vendors" ADD COLUMN "is_active" BOOLEAN NOT NULL DEFAULT true;
