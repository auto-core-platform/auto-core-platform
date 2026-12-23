-- AUT-3012: who confirmed a flagged shift as right, and when. The punch itself is not changed.
ALTER TABLE "attendance_events"
ADD COLUMN "review_confirmed_at" TIMESTAMP(3),
ADD COLUMN "review_confirmed_by_user_id" TEXT;
