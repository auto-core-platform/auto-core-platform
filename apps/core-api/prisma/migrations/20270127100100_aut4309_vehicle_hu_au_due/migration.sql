-- AUT-4309: persist the HU/AU state on the vehicle so the due list filters, sorts and pages in the database.
-- Expand-only.
--   hu_au_applies   the vehicle follows the German HU/AU, not the Austrian §57a: its site belongs to a
--                   German legal entity; without a site, the tenant has a German legal entity and either
--                   no other one or the vehicle carries an HU/AU date
--   hu_au_due_date  latest due date of the open HU_AU_DUE notices (entered date, nothing calculated)
--   hu_au_due_idx   month index of that date (year*12+month-1)
ALTER TABLE "vehicles"
  ADD COLUMN "hu_au_applies" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "hu_au_due_date" DATE,
  ADD COLUMN "hu_au_due_idx" INTEGER;

CREATE INDEX "idx_vehicles_tenant_hu_au_due"
  ON "vehicles" ("tenant_id", "hu_au_applies", "hu_au_due_idx", "id");

CREATE OR REPLACE FUNCTION acp_vehicle_hu_au_applies(
  p_tenant_id TEXT,
  p_site_id TEXT,
  p_due DATE
) RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
  SELECT CASE
    WHEN p_site_id IS NOT NULL THEN EXISTS (
      SELECT 1 FROM "sites" s
        JOIN "legal_entities" e ON e."id" = s."legal_entity_id" AND e."tenant_id" = s."tenant_id"
       WHERE s."tenant_id" = p_tenant_id AND s."id" = p_site_id AND e."country_iso" = 'DE')
    ELSE EXISTS (
        SELECT 1 FROM "legal_entities" e WHERE e."tenant_id" = p_tenant_id AND e."country_iso" = 'DE')
      AND (p_due IS NOT NULL OR NOT EXISTS (
        SELECT 1 FROM "legal_entities" e
         WHERE e."tenant_id" = p_tenant_id AND e."country_iso" IS DISTINCT FROM 'DE'))
  END;
$$;

-- Vehicle created or moved, or its HU/AU date changed.
CREATE OR REPLACE FUNCTION acp_hu_au_vehicle_sync()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW."hu_au_due_idx" := EXTRACT(YEAR FROM NEW."hu_au_due_date")::INTEGER * 12
                       + EXTRACT(MONTH FROM NEW."hu_au_due_date")::INTEGER - 1;
  NEW."hu_au_applies" := acp_vehicle_hu_au_applies(NEW."tenant_id", NEW."site_id", NEW."hu_au_due_date");
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_hu_au_vehicle
BEFORE INSERT OR UPDATE OF "site_id", "tenant_id", "hu_au_due_date", "hu_au_due_idx", "hu_au_applies"
ON "vehicles"
FOR EACH ROW EXECUTE FUNCTION acp_hu_au_vehicle_sync();

CREATE OR REPLACE FUNCTION acp_refresh_vehicle_hu_au_due(p_vehicle_id TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  v_tenant_id TEXT;
  v_due DATE;
BEGIN
  -- Lock the vehicle first so concurrent notice writes for one vehicle run one after the other.
  SELECT v."tenant_id" INTO v_tenant_id FROM "vehicles" v WHERE v."id" = p_vehicle_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  SELECT MAX(n."due_date") INTO v_due
    FROM "vehicle_notices" n
   WHERE n."tenant_id" = v_tenant_id AND n."vehicle_id" = p_vehicle_id
     AND n."type" = 'HU_AU_DUE' AND n."status" = 'OPEN';
  UPDATE "vehicles" v
     SET "hu_au_due_date" = v_due
   WHERE v."id" = p_vehicle_id AND v."hu_au_due_date" IS DISTINCT FROM v_due;
END;
$$;

CREATE OR REPLACE FUNCTION acp_hu_au_notice_sync()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') AND OLD."type" = 'HU_AU_DUE' THEN
    PERFORM acp_refresh_vehicle_hu_au_due(OLD."vehicle_id");
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') AND NEW."type" = 'HU_AU_DUE' THEN
    PERFORM acp_refresh_vehicle_hu_au_due(NEW."vehicle_id");
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER trg_hu_au_notices
AFTER INSERT OR UPDATE OR DELETE ON "vehicle_notices"
FOR EACH ROW EXECUTE FUNCTION acp_hu_au_notice_sync();

-- A site or legal entity appeared or moved: recompute the vehicles it decides.
CREATE OR REPLACE FUNCTION acp_hu_au_refresh_applies(p_tenant_id TEXT, p_site_id TEXT)
RETURNS VOID LANGUAGE sql AS $$
  UPDATE "vehicles" v
     SET "hu_au_applies" = acp_vehicle_hu_au_applies(v."tenant_id", v."site_id", v."hu_au_due_date")
   WHERE v."tenant_id" = p_tenant_id
     AND (p_site_id IS NULL OR v."site_id" IS NULL OR v."site_id" = p_site_id)
     AND v."hu_au_applies" IS DISTINCT FROM
         acp_vehicle_hu_au_applies(v."tenant_id", v."site_id", v."hu_au_due_date");
$$;

CREATE OR REPLACE FUNCTION acp_hu_au_site_sync()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  PERFORM acp_hu_au_refresh_applies(NEW."tenant_id", NEW."id");
  RETURN NULL;
END;
$$;

CREATE TRIGGER trg_hu_au_sites
AFTER INSERT OR UPDATE OF "legal_entity_id" ON "sites"
FOR EACH ROW EXECUTE FUNCTION acp_hu_au_site_sync();

CREATE OR REPLACE FUNCTION acp_hu_au_legal_entity_sync()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM acp_hu_au_refresh_applies(OLD."tenant_id", NULL);
  ELSE
    PERFORM acp_hu_au_refresh_applies(NEW."tenant_id", NULL);
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER trg_hu_au_legal_entities
AFTER INSERT OR DELETE OR UPDATE OF "country_iso" ON "legal_entities"
FOR EACH ROW EXECUTE FUNCTION acp_hu_au_legal_entity_sync();

-- Backfill: only tenants with a German legal entity can have a vehicle the HU/AU applies to.
UPDATE "vehicles" v
   SET "hu_au_applies" = true
 WHERE v."tenant_id" IN (SELECT e."tenant_id" FROM "legal_entities" e WHERE e."country_iso" = 'DE')
   AND acp_vehicle_hu_au_applies(v."tenant_id", v."site_id", v."hu_au_due_date");
