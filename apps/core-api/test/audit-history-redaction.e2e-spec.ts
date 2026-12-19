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
    options = { tenantId, execute: false, operator: 'ops-aut2666' };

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

  it('Scenario 2+3: the real run leaves field names and markers, a valid chain and one maintenance row', async () => {
    const before = await rows();
    const report = await redactAuditHistory(
      pool,
      { ...options, execute: true },
      anchors,
    );
    const after = await rows();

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
    const vehicles = after.filter((row) => row.entity_type === 'Vehicle');
    expect(vehicles.map((row) => row.after)).toEqual([
      { plate: 'W-12345' },
      { plate: 'W-99999' },
    ]);
    expect(after[0].hash).toBe(before[0].hash);

    const maintenance = after.filter((row) => row.source === AUDIT_REDACTION_SOURCE);
    expect(maintenance).toHaveLength(1);
    expect(maintenance[0].entity_label).toBeNull();
    expect(maintenance[0].after).toMatchObject({
      changedRows: 2,
      oldHeadIndex: before.length,
      oldHeadHash: before[before.length - 1].hash,
    });
    expect(JSON.stringify(maintenance[0])).not.toMatch(/@|Altzeile/);

    expect(report.before.headHash).toBe(before[before.length - 1].hash);
    expect(report.after?.status).toBe('OK');
    expect(report.after?.headHash).toBe(maintenance[0].hash);
    expect(report.after?.headHash).not.toBe(report.before.headHash);
    const check = await verify();
    expect(check.broken_chain_index).toBeNull();
    expect(check.verified_hash).toBe(report.after?.headHash);

    // Scenario 4: the new head is anchored outside the database.
    expect(report.anchor).toEqual({
      chainIndex: after.length,
      hash: report.after?.headHash,
    });
    expect(await anchors.latest(tenantId)).toMatchObject(report.anchor!);

    // Anti-criterion: no audit row is ever deleted.
    expect(after.length).toBe(before.length + 1);
    const ids = new Set(after.map((row) => row.id));
    expect(before.every((row) => ids.has(row.id))).toBe(true);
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
});
