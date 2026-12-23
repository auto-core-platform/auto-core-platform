-- AUT-2796: when a task last started to wait for the customer. A "seen" triage hint returns on the next wait.
-- A trigger, so every writer of the status sets it: mechanic pause and switch, office status picker, later ones.
ALTER TABLE "workshop_tasks" ADD COLUMN "waiting_customer_since" TIMESTAMP(3);

CREATE FUNCTION "set_workshop_task_waiting_customer_since"() RETURNS trigger AS $$
BEGIN
  IF NEW."status" = 'WAITING_CUSTOMER' AND (TG_OP = 'INSERT' OR OLD."status" IS DISTINCT FROM NEW."status") THEN
    NEW."waiting_customer_since" := clock_timestamp() AT TIME ZONE 'UTC';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "workshop_tasks_waiting_customer_since"
  BEFORE INSERT OR UPDATE OF "status" ON "workshop_tasks"
  FOR EACH ROW EXECUTE FUNCTION "set_workshop_task_waiting_customer_since"();
