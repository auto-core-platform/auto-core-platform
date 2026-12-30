-- AUT-4132: calendar file attached to the appointment confirmation and reschedule mails.
ALTER TABLE "notification_outbox" ADD COLUMN "calendar_ics" TEXT;
