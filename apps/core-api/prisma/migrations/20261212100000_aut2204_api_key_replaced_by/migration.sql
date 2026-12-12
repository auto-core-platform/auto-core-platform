-- AUT-2204: link a renewed API key to its successor.
ALTER TABLE "tenant_api_keys" ADD COLUMN "replaced_by_key_id" TEXT;
