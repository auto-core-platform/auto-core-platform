-- AUT-3531: SELECT options that are no longer offered but are still stored on records.
ALTER TABLE "custom_field_definitions" ADD COLUMN "retired_options" JSONB;
