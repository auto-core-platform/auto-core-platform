-- AUT-2054: in-app notice to the assigned mechanic when all part lines of a task are staged. Expand-only: one new enum value.
ALTER TYPE "NotificationEventType" ADD VALUE 'WORKSHOP_PARTS_READY';
