-- AUT-4196: record when the customer was told about worn or old tyres.
ALTER TABLE "tyre_sets" ADD COLUMN "customer_informed_at" TIMESTAMP(3);
