-- AUT-3505: the one summary push that follows a user's quiet hours.
ALTER TYPE "NotificationEventType" ADD VALUE 'PUSH_QUIET_DIGEST';
