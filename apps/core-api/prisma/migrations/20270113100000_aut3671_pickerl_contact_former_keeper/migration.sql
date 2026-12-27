-- AUT-3671: the Pickerl due list ignores contacts with a former keeper. Comparing the log's customer with
-- the vehicle's keeper is persisted on the log, so the list filters in the database without id lists.
ALTER TABLE "pickerl_contact_logs" ADD COLUMN "former_keeper" BOOLEAN NOT NULL DEFAULT false;

-- FOR SHARE: a keeper change running at the same time is waited for, so the log never compares with a
-- stale keeper.
CREATE OR REPLACE FUNCTION acp_pickerl_contact_log_keeper_sync()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  v_keeper TEXT;
BEGIN
  SELECT "customer_id" INTO v_keeper
    FROM "vehicles"
   WHERE "tenant_id" = NEW."tenant_id" AND "id" = NEW."vehicle_id"
     FOR SHARE;
  NEW."former_keeper" := NEW."customer_id" IS DISTINCT FROM v_keeper;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_pickerl_contact_log_keeper
BEFORE INSERT OR UPDATE OF "customer_id", "vehicle_id" ON "pickerl_contact_logs"
FOR EACH ROW EXECUTE FUNCTION acp_pickerl_contact_log_keeper_sync();

CREATE OR REPLACE FUNCTION acp_pickerl_vehicle_keeper_sync()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "pickerl_contact_logs"
     SET "former_keeper" = "customer_id" IS DISTINCT FROM NEW."customer_id"
   WHERE "tenant_id" = NEW."tenant_id" AND "vehicle_id" = NEW."id"
     AND "former_keeper" IS DISTINCT FROM ("customer_id" IS DISTINCT FROM NEW."customer_id");
  RETURN NULL;
END;
$$;

CREATE TRIGGER trg_pickerl_vehicle_keeper
AFTER UPDATE OF "customer_id" ON "vehicles"
FOR EACH ROW WHEN (OLD."customer_id" IS DISTINCT FROM NEW."customer_id")
EXECUTE FUNCTION acp_pickerl_vehicle_keeper_sync();

UPDATE "pickerl_contact_logs" l
   SET "former_keeper" = true
  FROM "vehicles" v
 WHERE v."tenant_id" = l."tenant_id" AND v."id" = l."vehicle_id"
   AND l."customer_id" IS DISTINCT FROM v."customer_id";
