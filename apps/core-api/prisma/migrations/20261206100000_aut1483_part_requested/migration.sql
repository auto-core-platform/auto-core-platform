-- AUT-1483: mechanic part requests get an explicit state and an in-app notice. Expand-only: two new enum values.
ALTER TYPE "WorkshopPartLineExecutionStatus" ADD VALUE 'REQUESTED';
ALTER TYPE "NotificationEventType" ADD VALUE 'WORKSHOP_PART_REQUESTED';
