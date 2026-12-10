-- AUT-1922: who sent an estimate version, so a send without email still shows who handed it over.
ALTER TABLE "workshop_estimate_versions" ADD COLUMN "sent_by_user_id" TEXT;
ALTER TABLE "workshop_estimate_versions" ADD CONSTRAINT "workshop_estimate_versions_sent_by_user_id_fkey" FOREIGN KEY ("sent_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
