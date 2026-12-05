import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import {
  LEGACY_DOC_MAPPING,
  LEGACY_LINE_MAPPING,
  legacyDocRecord,
  legacyLineRecord,
} from '../src/import/legacy-document-import.fixture.js';
import {
  createImportTestClient,
  setupImportE2eSuite,
} from './helpers/import-e2e-suite.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
} from './tenant-test-utils.js';

const SOURCE = 'synthetic-legacy';

describe('Legacy document import and read API (e2e)', () => {
  const suite = setupImportE2eSuite('aut629-legacy');
  const docs = createImportTestClient(suite, {
    entityType: 'LEGACY_INVOICE',
    sourceSystem: SOURCE,
    headers: Object.keys(LEGACY_DOC_MAPPING),
    auditEntityTypes: ['LegacyDocument'],
  });
  const lines = createImportTestClient(suite, {
    entityType: 'LEGACY_INVOICE',
    sourceSystem: SOURCE,
    headers: Object.keys(LEGACY_LINE_MAPPING),
    auditEntityTypes: ['LegacyDocument'],
  });

  beforeEach(async () => {
    for (const t of [suite.tenant, suite.otherTenant]) {
      await createTenantAwarePrisma(
        suite.basePrisma,
        t.tenantId,
      ).importSource.create({
        data: { tenant_id: t.tenantId, key: SOURCE, label: 'Synthetic' },
      });
    }
  });

  const get = (path: string, bearer = suite.token) =>
    request(suite.app.getHttpServer())
      .get(`/api${path}`)
      .set('Authorization', `Bearer ${bearer}`);

  async function importHistory() {
    await docs.applyJob((await docs.dryRun([legacyDocRecord()])).id);
    await lines.applyJob(
      (
        await lines.dryRun([
          legacyLineRecord(),
          legacyLineRecord({
            external_id: 'HL002',
            line_no: '2',
            description: 'Oil',
            line_type: 'PART',
            job_no: 'J2',
            job_text: 'Oil change',
            cost_bearer_label: 'GOODWILL',
          }),
        ])
      ).id,
    );
    return suite.prisma.legacyDocument.findFirstOrThrow({
      where: { tenant_id: suite.tenant.tenantId, external_id: 'H001' },
      include: { lines: true },
    });
  }

  async function roleToken(role: 'TECH' | 'SALES' | 'ACCOUNTING') {
    const uid = `e2e-${role}-${suite.tenant.tenantId}`;
    const email = `${uid}@example.com`;
    await suite.basePrisma.user.create({
      data: {
        firebaseUid: uid,
        email,
        active_tenant_id: suite.tenant.tenantId,
        memberships: {
          create: { tenant_id: suite.tenant.tenantId, role, is_active: true },
        },
      },
    });
    return createTestAuthToken(suite.app.get(AuthService), {
      tenantId: suite.tenant.tenantId,
      firebaseUid: uid,
      email,
      role,
    });
  }

  it('imports documents and lines with hashes, retention and cost bearers', async () => {
    const doc = await importHistory();
    expect(doc).toMatchObject({
      doc_no: 'OLD-001',
      origin: 'SOURCE',
      legal_hold: false,
    });
    expect(doc.payload_sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(doc.retain_until.toISOString().slice(0, 10)).toBe(
      `${doc.doc_date.getUTCFullYear() + 7}-12-31`,
    );
    expect(doc.lines.map((l) => [l.line_no, l.cost_bearer])).toEqual(
      expect.arrayContaining([
        [1, 'CUSTOMER'],
        [2, 'GOODWILL'],
      ]),
    );
    expect(
      await suite.prisma.invoice.count({
        where: { tenant_id: suite.tenant.tenantId },
      }),
    ).toBe(0);
  });

  it('warns and stores unknown references unlinked', async () => {
    const job = await docs.dryRun([legacyDocRecord()]);
    const rows = await docs.rowsOf(job.id);
    expect(rows[0].warnings?.map((w: { code: string }) => w.code)).toEqual(
      expect.arrayContaining([
        'IMPORT_UNKNOWN_CUSTOMER',
        'IMPORT_UNKNOWN_VEHICLE',
      ]),
    );
    await docs.applyJob(job.id);
    expect(
      await suite.prisma.legacyDocument.findFirstOrThrow({
        where: { tenant_id: suite.tenant.tenantId },
      }),
    ).toMatchObject({ customer_id: null, vehicle_id: null });
  });

  it('is idempotent and reports a changed source row as conflict', async () => {
    const before = await importHistory();
    const replay = await docs.dryRun([legacyDocRecord()]);
    expect(replay.totals).toMatchObject({ create: 0, skip: 1, error: 0 });
    const linesReplay = await lines.dryRun([legacyLineRecord()]);
    expect(linesReplay.totals).toMatchObject({ create: 0, skip: 1, error: 0 });

    const changed = await docs.dryRun([legacyDocRecord({ doc_no: 'OLD-999' })]);
    expect(changed.totals).toMatchObject({ create: 0, error: 1 });
    const [row] = await docs.rowsOf(changed.id);
    expect(row.errors?.[0]).toMatchObject({
      code: 'IMPORT_EVIDENCE_IMMUTABLE',
    });
    const after = await suite.prisma.legacyDocument.findFirstOrThrow({
      where: { id: before.id },
    });
    expect(after.doc_no).toBe('OLD-001');
    expect(after.payload_sha256).toBe(before.payload_sha256);
  });

  it('serves list and detail grouped by job, scoped to the tenant', async () => {
    const doc = await importHistory();
    const list = await get('/legacy-documents').expect(200);
    expect(list.body.data).toHaveLength(1);
    const detail = await get(`/legacy-documents/${doc.id}`).expect(200);
    expect(detail.body.jobs.map((j: { job_no: string }) => j.job_no)).toEqual([
      'J1',
      'J2',
    ]);
    expect(detail.body.retain_until).toBe(
      `${doc.doc_date.getUTCFullYear() + 7}-12-31`,
    );

    expect(
      (await get('/legacy-documents', suite.otherToken)).body.data,
    ).toEqual([]);
    await get(`/legacy-documents/${doc.id}`, suite.otherToken).expect(404);
  });

  it('enforces the role matrix: tech is denied, accounting may read, only admins hold', async () => {
    const doc = await importHistory();
    await get('/legacy-documents', await roleToken('TECH')).expect(403);
    await get(
      `/legacy-documents/${doc.id}`,
      await roleToken('ACCOUNTING'),
    ).expect(200);
    await request(suite.app.getHttpServer())
      .patch(`/api/legacy-documents/${doc.id}/legal-hold`)
      .set('Authorization', `Bearer ${await roleToken('SALES')}`)
      .send({ legal_hold: true })
      .expect(403);
  });

  it('audits a legal hold toggle and keeps the document otherwise unchanged', async () => {
    const doc = await importHistory();
    const response = await request(suite.app.getHttpServer())
      .patch(`/api/legacy-documents/${doc.id}/legal-hold`)
      .set('Authorization', `Bearer ${suite.token}`)
      .send({ legal_hold: true, reason: 'tax audit' })
      .expect(200);
    expect(response.body.legal_hold).toBe(true);
    const audits = await suite.prisma.auditLog.findMany({
      where: {
        tenant_id: suite.tenant.tenantId,
        entity_type: 'LegacyDocument',
        entity_id: doc.id,
        action: 'UPDATE',
      },
    });
    expect(audits).toHaveLength(1);
    expect(audits[0].after).toMatchObject({ legal_hold: true });
    const after = await suite.prisma.legacyDocument.findFirstOrThrow({
      where: { id: doc.id },
    });
    expect(after.payload_sha256).toBe(doc.payload_sha256);
  });
});
