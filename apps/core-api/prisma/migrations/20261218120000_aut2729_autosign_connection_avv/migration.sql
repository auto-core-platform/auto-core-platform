-- AUT-2729: AVV confirmation (user and time) and key change time of an autosign connection. Expand-only.
ALTER TABLE "autosign_connections"
  ADD COLUMN "api_key_changed_at" TIMESTAMP(3),
  ADD COLUMN "avv_confirmed_at" TIMESTAMP(3),
  ADD COLUMN "avv_confirmed_by_user_id" TEXT;

ALTER TABLE "autosign_connections"
  ADD CONSTRAINT "autosign_connections_avv_confirmed_by_user_id_fkey"
  FOREIGN KEY ("avv_confirmed_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A connection can only be enabled after the AVV was confirmed.
ALTER TABLE "autosign_connections"
  ADD CONSTRAINT "autosign_connections_enabled_needs_avv_chk"
  CHECK ("enabled" = false OR "avv_confirmed_at" IS NOT NULL);
