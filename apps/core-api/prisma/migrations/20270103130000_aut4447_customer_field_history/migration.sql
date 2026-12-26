-- AUT-4447: old and new values of customer saves, shown in the customer history and removed by an erasure.
ALTER TABLE "customers" ADD COLUMN "field_history" JSONB;
