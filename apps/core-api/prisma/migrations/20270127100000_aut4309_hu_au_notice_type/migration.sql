-- AUT-4309: own notice type for the German HU/AU due date. Expand-only.
-- Separate migration: a new enum value cannot be used in the transaction that adds it.
ALTER TYPE "VehicleNoticeType" ADD VALUE 'HU_AU_DUE';
