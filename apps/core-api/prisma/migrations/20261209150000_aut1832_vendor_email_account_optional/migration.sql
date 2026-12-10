-- AUT-1832: vendor email and account number become optional.
ALTER TABLE "vendors" ALTER COLUMN "email" DROP NOT NULL;
ALTER TABLE "vendors" ALTER COLUMN "account_number" DROP NOT NULL;

-- Clean up placeholder addresses the migration import used to invent.
UPDATE "vendors" SET "email" = NULL WHERE "email" LIKE 'migration-%@example.invalid';
