-- AUT-4526: platform flag and customer setting for the monthly collective invoice of counter sales.
ALTER TABLE "tenants" ADD COLUMN "counter_collective_billing_enabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "customers" ADD COLUMN "counter_collective_billing" BOOLEAN NOT NULL DEFAULT false;
