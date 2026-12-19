import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Test, TestingModule } from '@nestjs/testing';
import { Pool } from 'pg';
import { AppModule } from '../src/app.module.js';
import { LocalAuditAnchorStore } from '../src/audit/audit-anchor.store.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  AUDIT_REDACTION_SOURCE,
  AnchorFailedError,
  anchorReportedHead,
  redactAuditHistory,
  type RedactionOptions,
} from '../scripts/redact-audit-log-history.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

const SUFFIX = Date.now().toString(36);
const LAST_NAME = `Altzeile${SUFFIX}`;
const EMAIL = `altzeile-${SUFFIX}@example.com`;
const LABEL = `Max ${LAST_NAME}`;
const IBAN = 'AT611904300234573201';
const PERSONAL_VALUES = [LAST_NAME, EMAIL, LABEL, IBAN];

describe('Audit history redaction script (AUT-2666, e2e)', () => {
  let app: Awaited<ReturnType<TestingModule['createNestApplication']>>;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let pool: Pool;
  let tenantId: string;
  let anchorRoot: string;
  let anchors: LocalAuditAnchorStore;
  let options: RedactionOptions;

  const rows = () =>
    prisma.auditLog.findMany({
      where: { tenant_id: tenantId },
      orderBy: { chain_index: 'asc' },
    });
  const legacyRow = (
    entityType: string,
    entityId: string,
    data: { label?: string; before?: object; after?: object; diff?: object },
  ) =>
    prisma.auditLog.create({
      data: {
        tenant_id: tenantId,
        entity_type: entityType,
        entity_id: entityId,
        entity_label: data.label ?? null,
        action: 'UPDATE',
        actor_type: 'SYSTEM',
        before: data.before,
        after: data.after,
        diff: data.diff,
        changed_fields: [],
        redacted_fields: [],
      },
    });
  const chainPending = () =>
    pool.query('SELECT audit_logs_chain_pending($1)', [tenantId]);
  const verify = async () =>
    (
      await pool.query(
        'SELECT * FROM audit_logs_verify_chain($1, 0, NULL)',
        [tenantId],
      )
    ).rows[0] as { verified_index: number; verified_hash: string; broken_chain_index: number | null };

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    basePrisma = app.get<PrismaService>(PrismaService);
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
    tenantId = (await createTestTenant(basePrisma, 'aut2666')).tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    anchorRoot = await mkdtemp(join(tmpdir(), 'audit-redaction-anchor-'));
    anchors = new LocalAuditAnchorStore(anchorRoot, 'audit-anchors');
    options = { tenantId, execute: false, operator: 'ops-aut2666', anchorOnly: null };

    await legacyRow('Vehicle', 'veh-1', { after: { plate: 'W-12345' } });
    await legacyRow('Customer', 'cust-1', {
      label: LABEL,
      before: { last_name: LAST_NAME, email: EMAIL, type: 'PRIVATE' },
      after: { last_name: `${LAST_NAME}x`, email: EMAIL, type: 'PRIVATE' },
      diff: { last_name: { before: LAST_NAME, after: `${LAST_NAME}x` } },
    });
    await legacyRow('Vendor', 'ven-1', {
      label: 'Teile GmbH',
      after: { iban: IBAN, is_active: true },
    });
    await legacyRow('Vehicle', 'veh-2', { after: { plate: 'W-99999' } });
    await chainPending();
  });

  afterAll(async () => {
    await pool.end();
    await rm(anchorRoot, { recursive: true, force: true });
    await cleanupTestTenantGraph(basePrisma, tenantId);
    await teardownTestApp(app);
  });

  it('Scenario 1: the dry run reports rows and entity ids and writes nothing', async () => {
    const before = await rows();
    const report = await redactAuditHistory(pool, options, null);

    expect(report.mode).toBe('dry-run');
    expect(report.changedRows).toBe(2);
    expect(report.entities).toEqual(
      expect.arrayContaining([
        { entityType: 'Customer', entityId: 'cust-1' },
        { entityType: 'Vendor', entityId: 'ven-1' },
      ]),
    );
    expect(report.rechainedRows).toBe(3);
    expect(await rows()).toEqual(before);
  });

  describe('real run', () => {
    let before: Awaited<ReturnType<typeof rows>>;
    let after: Awaited<ReturnType<typeof rows>>;
    let report: Awaited<ReturnType<typeof redactAuditHistory>>;

    beforeAll(async () => {
      before = await rows();
      report = await redactAuditHistory(
        pool,
        { ...options, execute: true },
        anchors,
      );
      after = await rows();
    });

    it('Scenario 2: only field names and markers remain, no entity_label, the chain is valid', async () => {
      const serialized = JSON.stringify(after);
      for (const value of PERSONAL_VALUES) {
        expect(serialized).not.toContain(value);
      }
      const customer = after.find((row) => row.entity_id === 'cust-1');
      expect(customer?.entity_label).toBeNull();
      expect(customer?.diff).toEqual({
        last_name: { before: '[OMITTED]', after: '[OMITTED]' },
      });
      expect(customer?.after).toMatchObject({
        last_name: '[OMITTED]',
        type: 'PRIVATE',
      });
      // Full-row entity types stay as they were; only the hash chain behind the first change moves.
      expect(
        after.filter((row) => row.entity_type === 'Vehicle').map((row) => row.after),
      ).toEqual([{ plate: 'W-12345' }, { plate: 'W-99999' }]);
      expect(after[0].hash).toBe(before[0].hash);
      expect(report.after?.status).toBe('OK');
      const check = await verify();
      expect(check.broken_chain_index).toBeNull();
      expect(check.verified_hash).toBe(report.after?.headHash);
    });

    it('Scenario 3: exactly one ids-only maintenance row; the report names old and new head', () => {
      const maintenance = after.filter(
        (row) => row.source === AUDIT_REDACTION_SOURCE,
      );
      expect(maintenance).toHaveLength(1);
      expect(maintenance[0].entity_label).toBeNull();
      expect(maintenance[0].after).toMatchObject({
        changedRows: 2,
        oldHeadIndex: before.length,
        oldHeadHash: before[before.length - 1].hash,
      });
      expect(JSON.stringify(maintenance[0])).not.toMatch(/@|Altzeile/);
      expect(report.before.headHash).toBe(before[before.length - 1].hash);
      expect(report.before.anchor.status).toBe('NONE');
      expect(report.after?.headHash).toBe(maintenance[0].hash);
      expect(report.after?.headHash).not.toBe(report.before.headHash);
    });

    it('Scenario 4: the new head is anchored outside the database', async () => {
      expect(report.anchor).toEqual({
        chainIndex: after.length,
        hash: report.after?.headHash,
      });
      expect(await anchors.latest(tenantId)).toMatchObject(report.anchor!);
    });

    it('anti-criterion: no audit row is deleted', () => {
      expect(after.length).toBe(before.length + 1);
      const ids = new Set(after.map((row) => row.id));
      expect(before.every((row) => ids.has(row.id))).toBe(true);
    });
  });

  it('a second run finds nothing to change and adds no maintenance row', async () => {
    const before = await rows();
    const report = await redactAuditHistory(
      pool,
      { ...options, execute: true },
      anchors,
    );
    expect(report.changedRows).toBe(0);
    expect(report.after).toBeNull();
    expect(await rows()).toEqual(before);
  });

  it('refuses to run for real without an external anchor store', async () => {
    await expect(
      redactAuditHistory(pool, { ...options, execute: true }, null),
    ).rejects.toThrow(/anchored externally/);
  });

  it('aborts on an already broken chain and leaves the rows alone', async () => {
    await legacyRow('Customer', 'cust-2', {
      label: LABEL,
      after: { last_name: LAST_NAME },
    });
    await chainPending();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('acp.allow_purge', 'on', true)");
      await client.query(
        "UPDATE audit_logs SET entity_id = 'tampered' WHERE tenant_id = $1 AND entity_id = 'veh-1'",
        [tenantId],
      );
      await client.query('COMMIT');
    } finally {
      client.release();
    }
    const before = await rows();
    await expect(
      redactAuditHistory(pool, { ...options, execute: true }, anchors),
    ).rejects.toThrow(/is broken/);
    expect(await rows()).toEqual(before);
  });

  describe('external anchor guards', () => {
    const tenants: string[] = [];
    afterAll(async () => {
      for (const id of tenants) await cleanupTestTenantGraph(basePrisma, id);
    });

    const legacyTenant = async () => {
      const id = (await createTestTenant(basePrisma, 'aut2666a')).tenantId;
      tenants.push(id);
      await createTenantAwarePrisma(basePrisma, id).auditLog.create({
        data: {
          tenant_id: id,
          entity_type: 'Customer',
          entity_id: 'cust-a',
          entity_label: LABEL,
          action: 'UPDATE',
          actor_type: 'SYSTEM',
          after: { last_name: LAST_NAME },
          changed_fields: [],
          redacted_fields: [],
        },
      });
      await pool.query('SELECT audit_logs_chain_pending($1)', [id]);
      return { tenantId: id, options: { tenantId: id, execute: true, operator: 'ops-aut2666', anchorOnly: null as null | { index: number; hash: string } } };
    };
    const headOf = async (id: string) =>
      (
        await pool.query(
          'SELECT chain_index, hash FROM audit_logs WHERE tenant_id = $1 ORDER BY chain_index DESC LIMIT 1',
          [id],
        )
      ).rows[0] as { chain_index: number; hash: string };
    const rowCount = async (id: string) =>
      Number(
        (await pool.query('SELECT count(*) FROM audit_logs WHERE tenant_id = $1', [id]))
          .rows[0].count,
      );

    it('refuses a chain whose existing anchor no longer matches, and reports the status in a dry run', async () => {
      const t = await legacyTenant();
      const head = await headOf(t.tenantId);
      await anchors.append({
        tenantId: t.tenantId,
        chainIndex: head.chain_index,
        hash: 'recomputed-chain-hash',
        anchoredAt: new Date().toISOString(),
      });
      const dry = await redactAuditHistory(
        pool,
        { ...t.options, execute: false },
        anchors,
      );
      expect(dry.before.anchor).toMatchObject({ status: 'MISMATCH', chainIndex: head.chain_index });
      await expect(redactAuditHistory(pool, t.options, anchors)).rejects.toThrow(
        /does not match/,
      );
      expect(await rowCount(t.tenantId)).toBe(1);
      expect((await headOf(t.tenantId)).hash).toBe(head.hash);
    });

    it('refuses to run when the anchor store cannot be read', async () => {
      const t = await legacyTenant();
      const broken = {
        append: anchors.append.bind(anchors),
        latest: () => Promise.reject(new Error('store down')),
      };
      await expect(redactAuditHistory(pool, t.options, broken)).rejects.toThrow(
        /could not be read/,
      );
      expect(await rowCount(t.tenantId)).toBe(1);
    });

    const failingOnce = () => {
      let failNext = true;
      return {
        latest: anchors.latest.bind(anchors),
        append: (anchor: Parameters<typeof anchors.append>[0]) => {
          if (!failNext) return anchors.append(anchor);
          failNext = false;
          return Promise.reject(new Error('GCS outage'));
        },
      };
    };
    const failedRun = async () => {
      const t = await legacyTenant();
      const oldHead = await headOf(t.tenantId);
      await anchors.append({
        tenantId: t.tenantId,
        chainIndex: oldHead.chain_index,
        hash: oldHead.hash,
        anchoredAt: new Date().toISOString(),
      });
      const flaky = failingOnce();
      const error = await redactAuditHistory(pool, t.options, flaky).catch(
        (e: unknown) => e,
      );
      return { t, oldHead, error };
    };

    it('a failed anchor write keeps the full report, and --anchor-only with the reported head completes it', async () => {
      const { t, error } = await failedRun();
      expect(error).toBeInstanceOf(AnchorFailedError);
      const report = (error as AnchorFailedError).report;
      expect(report.changedRows).toBe(1);
      expect(report.entities).toEqual([{ entityType: 'Customer', entityId: 'cust-a' }]);
      expect(report.before.headHash).not.toBe(report.after?.headHash);
      expect(await rowCount(t.tenantId)).toBe(2);

      const head = {
        index: report.after!.headIndex,
        hash: report.after!.headHash!,
      };
      const anchored = await anchorReportedHead(
        pool,
        { ...t.options, execute: false, anchorOnly: head },
        anchors,
      );
      expect(anchored).toEqual({ chainIndex: head.index, hash: head.hash });
      expect(await anchors.latest(t.tenantId)).toMatchObject(anchored);
      expect(await rowCount(t.tenantId)).toBe(2);
    });

    it('a plain second --execute after a failed anchor is refused (no implicit anchor-only path)', async () => {
      const { t, oldHead } = await failedRun();
      await expect(redactAuditHistory(pool, t.options, anchors)).rejects.toThrow(
        /does not match/,
      );
      expect((await anchors.latest(t.tenantId))?.hash).toBe(oldHead.hash);
    });

    it('a forged maintenance row with a recomputed chain is refused and the old anchor stays', async () => {
      const t = await legacyTenant();
      const head = await headOf(t.tenantId);
      await anchors.append({
        tenantId: t.tenantId,
        chainIndex: head.chain_index,
        hash: head.hash,
        anchoredAt: new Date().toISOString(),
      });
      // Attacker: forged maintenance row, then the row content changes and the chain is recomputed.
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query("SELECT set_config('acp.allow_purge', 'on', true)");
        await client.query(
          `INSERT INTO audit_logs (id, tenant_id, entity_type, entity_id, action, actor_type, source, "after")
           VALUES (gen_random_uuid()::text, $1, 'AuditLog', $1, 'UPDATE', 'SYSTEM', $2, '{"oldHeadIndex": 999999999}'::jsonb)`,
          [t.tenantId, AUDIT_REDACTION_SOURCE],
        );
        await client.query('SELECT audit_logs_chain_pending($1)', [t.tenantId]);
        await client.query(
          "UPDATE audit_logs SET entity_id = 'cust-forged' WHERE tenant_id = $1 AND chain_index = 1",
          [t.tenantId],
        );
        await client.query(
          `DO $$ DECLARE r audit_logs; prev TEXT := NULL; BEGIN
             FOR r IN SELECT * FROM audit_logs WHERE tenant_id = '${t.tenantId}' ORDER BY chain_index LOOP
               UPDATE audit_logs SET prev_hash = prev WHERE id = r.id;
               UPDATE audit_logs a SET hash = audit_logs_compute_hash(a) WHERE a.id = r.id RETURNING a.hash INTO prev;
             END LOOP; END $$`,
        );
        await client.query('COMMIT');
      } finally {
        client.release();
      }
      await expect(redactAuditHistory(pool, t.options, anchors)).rejects.toThrow(
        /does not match/,
      );
      expect((await anchors.latest(t.tenantId))?.hash).toBe(head.hash);
      // No run reported a head, so the operator holds nothing that matches the forged row.
      await expect(
        anchorReportedHead(
          pool,
          { ...t.options, execute: false, anchorOnly: { index: 2, hash: 'f'.repeat(64) } },
          anchors,
        ),
      ).rejects.toThrow(/does not match the maintenance row/);
      expect((await anchors.latest(t.tenantId))?.hash).toBe(head.hash);
    });
  });
});
