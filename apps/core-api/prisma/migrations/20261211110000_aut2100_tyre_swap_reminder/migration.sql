-- AUT-2100: season-swap reminder mail for stored tyre sets. Expand-only: one enum value and one nullable column.
ALTER TYPE "NotificationEventType" ADD VALUE 'TYRE_SWAP_REMINDER';
ALTER TABLE "tyre_sets" ADD COLUMN "swap_reminded_at" TIMESTAMP(3);
