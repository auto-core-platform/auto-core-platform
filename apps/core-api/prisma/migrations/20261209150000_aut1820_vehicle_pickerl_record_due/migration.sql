-- AUT-1820: persist the Pickerl due state on the vehicle so the due list filters, sorts, counts and pages
-- in the database instead of loading every customer vehicle. The status itself depends on "today" and is
-- derived from these columns at query time (apps/core-api/src/vehicle/pickerl/pickerl-due-buckets.ts).
--
--   pickerl_record_month_idx  latest inspection record's sticker expiry as year*12+month-1 (null: no record)
--   pickerl_forced_unknown    status is UNKNOWN whatever the dates say: manual records of one day disagree
--                             on the expiry, an inspection exchange import is in CONFLICT, or the latest
--                             confirmed final NEGATIVE external result is not cleared by a later POSITIVE
--   pickerl_due_idx_legacy    due month index under the legacy 3-2-1 rule set: record, else EZ + 3 years
--   pickerl_due_idx_kfg42     due month index under the KFG 42 rule set (4-2-2-2-1): record, else EZ + 4 years
ALTER TABLE "vehicles"
  ADD COLUMN "pickerl_record_month_idx" INTEGER,
  ADD COLUMN "pickerl_forced_unknown" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "pickerl_due_idx_legacy" INTEGER,
  ADD COLUMN "pickerl_due_idx_kfg42" INTEGER;

CREATE OR REPLACE FUNCTION acp_pickerl_due_state(
  p_vehicle_id TEXT,
  p_tenant_id TEXT,
  p_first_registration DATE,
  OUT o_record_idx INTEGER,
  OUT o_forced_unknown BOOLEAN,
  OUT o_due_legacy INTEGER,
  OUT o_due_kfg42 INTEGER
) LANGUAGE plpgsql STABLE AS $$
DECLARE
  v_first_idx INTEGER;
BEGIN
  -- Latest record by inspected_on (ties: later expiry), as selectPickerlComputationRecords picks it.
  SELECT r.plaketten_valid_until_year * 12 + r.plaketten_valid_until_month - 1
    INTO o_record_idx
    FROM "vehicle_inspection_records" r
   WHERE r.tenant_id = p_tenant_id AND r.vehicle_id = p_vehicle_id
   ORDER BY r.inspected_on DESC, r.plaketten_valid_until_year DESC, r.plaketten_valid_until_month DESC
   LIMIT 1;

  o_forced_unknown :=
    -- manual records of one day with different expiry
    EXISTS (
      SELECT 1
        FROM "vehicle_inspection_records" r
       WHERE r.tenant_id = p_tenant_id AND r.vehicle_id = p_vehicle_id AND r.source = 'MANUAL'
       GROUP BY r.inspected_on
      HAVING COUNT(DISTINCT (r.plaketten_valid_until_year * 12 + r.plaketten_valid_until_month)) > 1
    )
    -- open exchange conflict
    OR EXISTS (
      SELECT 1 FROM "inspection_exchange_imports" i
       WHERE i.tenant_id = p_tenant_id AND i.vehicle_id = p_vehicle_id AND i.state = 'CONFLICT'
    )
    -- latest confirmed final NEGATIVE result without a later confirmed final INITIAL POSITIVE one
    OR (
      EXISTS (
        SELECT 1 FROM "external_inspection_results" n
         WHERE n.tenant_id = p_tenant_id AND n.vehicle_id = p_vehicle_id
           AND n.outcome = 'NEGATIVE' AND n.acknowledgement_state = 'CONFIRMED' AND n.finality = 'FINAL'
      )
      AND NOT EXISTS (
        SELECT 1 FROM "external_inspection_results" p
         WHERE p.tenant_id = p_tenant_id AND p.vehicle_id = p_vehicle_id
           AND p.outcome = 'POSITIVE' AND p.acknowledgement_state = 'CONFIRMED' AND p.finality = 'FINAL'
           AND p.occurrence_kind = 'INITIAL'
           AND p.plate_valid_until_year IS NOT NULL AND p.plate_valid_until_month IS NOT NULL
           AND p.report_identity_id IS NOT NULL
           AND p.inspected_at > (
             SELECT MAX(n2.inspected_at) FROM "external_inspection_results" n2
              WHERE n2.tenant_id = p_tenant_id AND n2.vehicle_id = p_vehicle_id
                AND n2.outcome = 'NEGATIVE' AND n2.acknowledgement_state = 'CONFIRMED' AND n2.finality = 'FINAL')
      )
    );

  IF p_first_registration IS NOT NULL THEN
    v_first_idx := EXTRACT(YEAR FROM p_first_registration)::INTEGER * 12
                 + EXTRACT(MONTH FROM p_first_registration)::INTEGER - 1;
  END IF;
  o_due_legacy := COALESCE(o_record_idx, v_first_idx + 36);
  o_due_kfg42 := COALESCE(o_record_idx, v_first_idx + 48);
END;
$$;

-- Child tables changed: recompute the state of the affected vehicle.
CREATE OR REPLACE FUNCTION acp_refresh_vehicle_pickerl_due(p_vehicle_id TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  v_tenant_id TEXT;
  v_first_registration DATE;
  s RECORD;
BEGIN
  -- Lock the vehicle first: concurrent child writes for one vehicle then run one after the other, and
  -- the state query below (VOLATILE, fresh snapshot) sees the other transaction's committed rows.
  SELECT v."tenant_id", v."first_registration_date"
    INTO v_tenant_id, v_first_registration
    FROM "vehicles" v
   WHERE v."id" = p_vehicle_id
     FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT * INTO s FROM acp_pickerl_due_state(p_vehicle_id, v_tenant_id, v_first_registration);

  UPDATE "vehicles" v
     SET "pickerl_record_month_idx" = s.o_record_idx,
         "pickerl_forced_unknown" = s.o_forced_unknown,
         "pickerl_due_idx_legacy" = s.o_due_legacy,
         "pickerl_due_idx_kfg42" = s.o_due_kfg42
   WHERE v."id" = p_vehicle_id
     AND (v."pickerl_record_month_idx" IS DISTINCT FROM s.o_record_idx
          OR v."pickerl_forced_unknown" IS DISTINCT FROM s.o_forced_unknown
          OR v."pickerl_due_idx_legacy" IS DISTINCT FROM s.o_due_legacy
          OR v."pickerl_due_idx_kfg42" IS DISTINCT FROM s.o_due_kfg42);
END;
$$;

CREATE OR REPLACE FUNCTION acp_pickerl_due_child_sync()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    PERFORM acp_refresh_vehicle_pickerl_due(OLD.vehicle_id);
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    PERFORM acp_refresh_vehicle_pickerl_due(NEW.vehicle_id);
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER trg_pickerl_due_inspection_records
AFTER INSERT OR UPDATE OR DELETE ON "vehicle_inspection_records"
FOR EACH ROW EXECUTE FUNCTION acp_pickerl_due_child_sync();

CREATE TRIGGER trg_pickerl_due_exchange_imports
AFTER INSERT OR UPDATE OR DELETE ON "inspection_exchange_imports"
FOR EACH ROW EXECUTE FUNCTION acp_pickerl_due_child_sync();

CREATE TRIGGER trg_pickerl_due_external_results
AFTER INSERT OR UPDATE OR DELETE ON "external_inspection_results"
FOR EACH ROW EXECUTE FUNCTION acp_pickerl_due_child_sync();

-- First registration changed (or vehicle created): the registration-based due month moves with it.
CREATE OR REPLACE FUNCTION acp_pickerl_due_vehicle_sync()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  s RECORD;
BEGIN
  SELECT * INTO s FROM acp_pickerl_due_state(NEW."id", NEW."tenant_id", NEW."first_registration_date");
  NEW."pickerl_record_month_idx" := s.o_record_idx;
  NEW."pickerl_forced_unknown" := s.o_forced_unknown;
  NEW."pickerl_due_idx_legacy" := s.o_due_legacy;
  NEW."pickerl_due_idx_kfg42" := s.o_due_kfg42;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_pickerl_due_vehicle
BEFORE INSERT OR UPDATE OF "first_registration_date" ON "vehicles"
FOR EACH ROW EXECUTE FUNCTION acp_pickerl_due_vehicle_sync();

-- Backfill every vehicle (the role may change later, so not only customer vehicles).
UPDATE "vehicles" v
   SET ("pickerl_record_month_idx", "pickerl_forced_unknown", "pickerl_due_idx_legacy", "pickerl_due_idx_kfg42") = (
     SELECT s.o_record_idx, s.o_forced_unknown, s.o_due_legacy, s.o_due_kfg42
       FROM acp_pickerl_due_state(v."id", v."tenant_id", v."first_registration_date") s
   );

CREATE INDEX "idx_vehicles_tenant_pickerl_due_legacy"
  ON "vehicles"("tenant_id", "pickerl_due_idx_legacy", "id");
CREATE INDEX "idx_vehicles_tenant_pickerl_due_kfg42"
  ON "vehicles"("tenant_id", "pickerl_due_idx_kfg42", "id");
