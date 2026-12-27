-- AUT-3196: push to the mechanic once the advisor answered a finding. Expand-only: one new enum value.
ALTER TYPE "NotificationEventType" ADD VALUE 'WORKSHOP_FINDING_DECIDED';
