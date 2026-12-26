-- AUT-4520: customer pays immediately or on account, with an optional credit limit.
CREATE TYPE "CustomerPaymentMode" AS ENUM ('IMMEDIATE', 'ON_ACCOUNT');

-- Existing customers stay NULL, which behaves as before (on account).
ALTER TABLE "customers"
  ADD COLUMN "payment_mode" "CustomerPaymentMode",
  ADD COLUMN "credit_limit" DECIMAL(12,2);

-- Existing companies keep today's behaviour; only companies created from now on start with "immediately".
ALTER TABLE "tenants"
  ADD COLUMN "default_customer_payment_mode" "CustomerPaymentMode" NOT NULL DEFAULT 'ON_ACCOUNT';
ALTER TABLE "tenants" ALTER COLUMN "default_customer_payment_mode" SET DEFAULT 'IMMEDIATE';

-- Every way a customer is created takes the company setting. Own payment days mean "on account".
CREATE FUNCTION "customers_default_payment_mode"() RETURNS trigger AS $$
BEGIN
  IF NEW."payment_mode" IS NULL THEN
    IF NEW."payment_terms_days" IS NOT NULL THEN
      NEW."payment_mode" := 'ON_ACCOUNT';
    ELSE
      SELECT "default_customer_payment_mode" INTO NEW."payment_mode"
        FROM "tenants" WHERE "id" = NEW."tenant_id";
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "customers_default_payment_mode"
  BEFORE INSERT ON "customers"
  FOR EACH ROW EXECUTE FUNCTION "customers_default_payment_mode"();
