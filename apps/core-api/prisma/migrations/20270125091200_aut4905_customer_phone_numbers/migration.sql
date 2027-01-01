-- AUT-4905: several phone numbers per customer. Stored numbers stay the preferred number, without a kind.
CREATE TYPE "CustomerPhoneKind" AS ENUM ('MOBILE', 'HOME', 'WORK', 'OTHER');

ALTER TABLE "customers"
    ADD COLUMN "phone_kind" "CustomerPhoneKind",
    ADD COLUMN "phone_note" VARCHAR(100),
    ADD COLUMN "further_phones" JSONB NOT NULL DEFAULT '[]',
    ADD COLUMN "further_phone_digits" TEXT;

CREATE INDEX "customers_further_phone_digits_trgm_idx" ON "customers" USING GIN ("further_phone_digits" gin_trgm_ops);
