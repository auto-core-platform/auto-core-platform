-- AUT-1921: a sent estimate version records how it reached the customer (additive, nullable).
-- Rollback:
--   ALTER TABLE workshop_estimate_versions DROP COLUMN sent_channel; DROP TYPE "EstimateSendChannel";
CREATE TYPE "EstimateSendChannel" AS ENUM ('EMAIL', 'IN_PERSON');
ALTER TABLE "workshop_estimate_versions" ADD COLUMN "sent_channel" "EstimateSendChannel";
