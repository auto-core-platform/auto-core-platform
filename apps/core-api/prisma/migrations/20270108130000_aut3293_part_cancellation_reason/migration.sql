-- AUT-3293: why the parts department cancelled a single order line.
ALTER TABLE "part_cancellations" ADD COLUMN "reason" VARCHAR(500);
