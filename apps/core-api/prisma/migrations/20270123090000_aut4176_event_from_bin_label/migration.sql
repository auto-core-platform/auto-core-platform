-- AUT-4176: the Fach a set was moved away from, so the history can say "von ... nach ...".
ALTER TABLE "tyre_set_events" ADD COLUMN "from_bin_label" TEXT;
