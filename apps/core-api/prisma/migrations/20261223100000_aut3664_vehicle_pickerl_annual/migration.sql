-- AUT-3664: vehicles due every year (taxi, ambulance, class N, bus, trailer over 3.5 t). The persisted due
-- month without an inspection record is then EZ + 12 months under both rule sets.
ALTER TABLE "vehicles" ADD COLUMN "pickerl_annual" BOOLEAN NOT NULL DEFAULT false;

-- New parameter, so the old three-argument signature is dropped rather than replaced.
DROP FUNCTION acp_pickerl_due_state(TEXT, TEXT, DATE);

CREATE OR REPLACE FUNCTION acp_pickerl_due_state(
  p_vehicle_id TEXT,
  p_tenant_id TEXT,
  p_first_registration DATE,
  p_annual BOOLEAN,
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
  o_due_legacy := COALESCE(o_record_idx, v_first_idx + CASE WHEN p_annual THEN 12 ELSE 36 END);
  o_due_kfg42 := COALESCE(o_record_idx, v_first_idx + CASE WHEN p_annual THEN 12 ELSE 48 END);
END;
$$;

CREATE OR REPLACE FUNCTION acp_refresh_vehicle_pickerl_due(p_vehicle_id TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  v_tenant_id TEXT;
  v_first_registration DATE;
  v_annual BOOLEAN;
  s RECORD;
BEGIN
  -- Lock the vehicle first: concurrent child writes for one vehicle then run one after the other, and
  -- the state query below (VOLATILE, fresh snapshot) sees the other transaction's committed rows.
  SELECT v."tenant_id", v."first_registration_date", v."pickerl_annual"
    INTO v_tenant_id, v_first_registration, v_annual
    FROM "vehicles" v
   WHERE v."id" = p_vehicle_id
     FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT * INTO s FROM acp_pickerl_due_state(p_vehicle_id, v_tenant_id, v_first_registration, v_annual);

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

CREATE OR REPLACE FUNCTION acp_pickerl_due_vehicle_sync()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  s RECORD;
BEGIN
  SELECT * INTO s FROM acp_pickerl_due_state(NEW."id", NEW."tenant_id", NEW."first_registration_date", NEW."pickerl_annual");
  NEW."pickerl_record_month_idx" := s.o_record_idx;
  NEW."pickerl_forced_unknown" := s.o_forced_unknown;
  NEW."pickerl_due_idx_legacy" := s.o_due_legacy;
  NEW."pickerl_due_idx_kfg42" := s.o_due_kfg42;
  RETURN NEW;
END;
$$;

DROP TRIGGER trg_pickerl_due_vehicle ON "vehicles";
CREATE TRIGGER trg_pickerl_due_vehicle
BEFORE INSERT OR UPDATE OF "first_registration_date", "pickerl_annual" ON "vehicles"
FOR EACH ROW EXECUTE FUNCTION acp_pickerl_due_vehicle_sync();
