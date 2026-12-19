-- AUT-2731: connection health (consecutive sync failures, probe attempts), refresh throttle, retry link and
-- staff notice event types for autosign. Expand-only.
ALTER TABLE "autosign_connections"
  ADD COLUMN "consecutive_sync_failures" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "probe_attempts" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "signature_requests"
  ADD COLUMN "last_refresh_requested_at" TIMESTAMP(3),
  ADD COLUMN "replaces_request_id" TEXT;

ALTER TABLE "signature_requests"
  ADD CONSTRAINT "signature_requests_replaces_fkey"
  FOREIGN KEY ("tenant_id", "replaces_request_id") REFERENCES "signature_requests"("tenant_id", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- A request is replaced at most once: a double click on "Erneut versuchen" creates one new request.
CREATE UNIQUE INDEX "signature_requests_replaces_uq" ON "signature_requests"("tenant_id", "replaces_request_id");

ALTER TYPE "NotificationEventType" ADD VALUE 'AUTOSIGN_CONNECTION_PAUSED';
ALTER TYPE "NotificationEventType" ADD VALUE 'AUTOSIGN_CONNECTION_RESUMED';
