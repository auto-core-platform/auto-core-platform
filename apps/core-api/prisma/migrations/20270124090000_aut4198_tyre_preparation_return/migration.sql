-- AUT-4198: day the wheels were prepared for, and when they were put back on the shelf.
ALTER TABLE "tyre_set_preparations"
  ADD COLUMN "prepared_for_start_at" TIMESTAMP(3),
  ADD COLUMN "returned_at" TIMESTAMP(3);
