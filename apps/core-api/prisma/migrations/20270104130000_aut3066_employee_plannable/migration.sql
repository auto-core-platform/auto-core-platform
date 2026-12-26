-- AUT-3066: NULL means "role default" (mechanics plannable), so existing mechanics stay plannable.
ALTER TABLE "employees" ADD COLUMN "plannable" BOOLEAN;
