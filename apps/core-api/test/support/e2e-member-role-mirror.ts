/**
 * AUT-869: authorization reads only the OWNER/DEMO flags and the role assignments, while many e2e specs write
 * `tenant_members.role` directly (nested creates, role switches). This test-database trigger mirrors such a write
 * the way `syncMemberShadowFromLegacy` does for the application writers. It is deferred to the commit, so a
 * writer that mirrors in its own transaction finds nothing left to change.
 *
 * `roles-shadow.e2e-spec.ts` drops it: that spec proves the application writers and the backfill.
 * The stored permissions stay empty: the resolver takes those of a system role from the code.
 */
import pg from 'pg';

const FUNCTION = 'e2e_mirror_member_role';
export const E2E_MEMBER_ROLE_MIRROR_TRIGGER = 'e2e_mirror_member_role';

const INSTALL = `
CREATE OR REPLACE FUNCTION ${FUNCTION}() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  member record;
  wanted text;
BEGIN
  SELECT id, tenant_id, role::text AS role INTO member FROM tenant_members WHERE id = NEW.id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  wanted := CASE WHEN member.role IN ('OWNER', 'DEMO') THEN NULL ELSE member.role END;

  UPDATE tenant_members
     SET is_owner = (member.role = 'OWNER'), is_demo = (member.role = 'DEMO')
   WHERE id = member.id
     AND (is_owner, is_demo) IS DISTINCT FROM (member.role = 'OWNER', member.role = 'DEMO');

  DELETE FROM tenant_member_role_assignments a
   USING tenant_roles r
   WHERE a.member_id = member.id AND r.id = a.role_id
     AND r.system_key IS NOT NULL AND r.system_key IS DISTINCT FROM wanted;

  IF wanted IS NOT NULL THEN
    INSERT INTO tenant_roles (id, tenant_id, name, permission_ids, system_key, ui_profile, updated_at)
    VALUES (gen_random_uuid()::text, member.tenant_id, wanted, '{}', wanted,
            CASE WHEN wanted = 'TECH' THEN 'MECHANIC' ELSE 'STANDARD' END, now())
    ON CONFLICT (tenant_id, system_key) DO NOTHING;

    INSERT INTO tenant_member_role_assignments (id, tenant_id, member_id, role_id)
    SELECT gen_random_uuid()::text, member.tenant_id, member.id, r.id
      FROM tenant_roles r
     WHERE r.tenant_id = member.tenant_id AND r.system_key = wanted
    ON CONFLICT (tenant_id, member_id, role_id, site_id) DO NOTHING;
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS ${E2E_MEMBER_ROLE_MIRROR_TRIGGER} ON tenant_members;
CREATE CONSTRAINT TRIGGER ${E2E_MEMBER_ROLE_MIRROR_TRIGGER}
  AFTER INSERT OR UPDATE OF role ON tenant_members
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION ${FUNCTION}();
`;

async function runOnTestDatabase(sql: string): Promise<void> {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    // One statement string, so the whole script runs in one implicit transaction.
    await client.query(sql);
  } finally {
    await client.end();
  }
}

export function installMemberRoleMirror(): Promise<void> {
  return runOnTestDatabase(INSTALL);
}

export function dropMemberRoleMirror(): Promise<void> {
  return runOnTestDatabase(
    `DROP TRIGGER IF EXISTS ${E2E_MEMBER_ROLE_MIRROR_TRIGGER} ON tenant_members`,
  );
}
