-- AUT-1149 (ADR-0042 section 7): public API write scopes are off for every tenant until enabled.
ALTER TABLE "tenants" ADD COLUMN "public_api_write_enabled" BOOLEAN NOT NULL DEFAULT false;
