import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { serializeCsv } from '../src/import/csv-parse.util.js';
import { AuthService } from '../src/auth/auth.service.js';
import {
  LEGACY_DOC_MAPPING,
  LEGACY_LINE_MAPPING,
  legacyDocRecord,
  legacyLineRecord,
} from '../src/import/legacy-document-import.fixture.js';
import { hashSourceRow } from '../src/import/legacy-document-import.logic.js';
import {
  createImportTestClient,
  setupImportE2eSuite,
} from './helpers/import-e2e-suite.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
} from './tenant-test-utils.js';

const SOURCE = 'synthetic-legacy';
const FIXTURE_MANIFEST = JSON.parse(
  readFileSync(
    join(process.cwd(), 'test/fixtures/migration-csv-v1/manifest.json'),
    'utf8',
  ),
) as Record<string, any>;

describe('Legacy document import and read API (e2e)', () => {
  const suite = setupImportE2eSuite('aut629-legacy');
  const client = (
    entityType: 'LEGACY_INVOICE' | 'LEGACY_SERVICE_ORDER',
    headers: string[],
  ) =>
    createImportTestClient(suite, {
      entityType,
      sourceSystem: SOURCE,
      headers,
      auditEntityTypes: ['LegacyDocument'],
    });
  const documentHeaders = Object.keys(LEGACY_DOC_MAPPING);
  const docs = client('LEGACY_INVOICE', documentHeaders);
  const serviceOrders = client('LEGACY_SERVICE_ORDER', documentHeaders);
  const lines = client('LEGACY_INVOICE', Object.keys(LEGACY_LINE_MAPPING));
  const correctionDocs = client('LEGACY_INVOICE', [
    ...documentHeaders,
    'corrected_doc_no',
  ]);
  const dueDateDocs = client('LEGACY_INVOICE', [
    ...documentHeaders,
    'due_date',
  ]);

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
    // The evidence is verifiable from the database alone: the stored source cells hash to the stored digest.
    const sourceRow = (
      doc.payload_json as { source_row: Record<string, string> }
    ).source_row;
    expect(hashSourceRow(sourceRow)).toBe(doc.payload_sha256);
    for (const line of doc.lines) {
      const stored = line.payload_json as {
        source_row: Record<string, string>;
        payload_sha256: string;
      };
      expect(hashSourceRow(stored.source_row)).toBe(stored.payload_sha256);
    }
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

  it('keeps the due date of the file and calculates none (AUT-4370)', async () => {
    // Two weeks after the fixture's own document date.
    const due = new Date(legacyDocRecord().doc_date);
    due.setUTCDate(due.getUTCDate() + 14);
    const dueDay = due.toISOString().slice(0, 10);
    const job = await dueDateDocs.dryRun([
      legacyDocRecord({ external_id: 'H-DUE', due_date: dueDay }),
      legacyDocRecord({ external_id: 'H-EMPTY', due_date: '' }),
      legacyDocRecord({ external_id: 'H-BAD', due_date: '14.10.2026' }),
    ]);
    expect(job.totals).toMatchObject({ create: 2, error: 1 });
    await dueDateDocs.applyJob(job.id);
    await docs.applyJob(
      (await docs.dryRun([legacyDocRecord({ external_id: 'H-NOCOL' })])).id,
    );

    const stored = await suite.prisma.legacyDocument.findMany({
      where: { tenant_id: suite.tenant.tenantId },
      orderBy: { external_id: 'asc' },
    });
    const served = await Promise.all(
      stored.map(async (row) => {
        const response = await get(`/legacy-documents/${row.id}`).expect(200);
        return [row.external_id, response.body.due_date];
      }),
    );
    expect(served).toEqual([
      ['H-DUE', dueDay],
      ['H-EMPTY', null],
      ['H-NOCOL', null],
    ]);
  });

  it('WHEN the company is German THEN invoices are kept 8 and orders 6 years', async () => {
    await suite.prisma.legalEntity.updateMany({
      where: { tenant_id: suite.tenant.tenantId },
      data: { country_iso: 'DE' },
    });
    await docs.applyJob((await docs.dryRun([legacyDocRecord()])).id);
    await serviceOrders.applyJob(
      (
        await serviceOrders.dryRun([
          legacyDocRecord({
            external_id: 'S001',
            doc_no: 'ORD-001',
            doc_type: 'SERVICE_ORDER',
          }),
        ])
      ).id,
    );
    const stored = await suite.prisma.legacyDocument.findMany({
      where: { tenant_id: suite.tenant.tenantId },
      orderBy: { doc_no: 'asc' },
    });
    expect(
      stored.map(
        (d) => d.retain_until.getUTCFullYear() - d.doc_date.getUTCFullYear(),
      ),
    ).toEqual([8, 6]);
  });

  it('links a credit memo and its invoice in any row order, within company and source (AUT-4371)', async () => {
    const memo = (external_id: string, over: Record<string, string> = {}) =>
      legacyDocRecord({
        external_id,
        doc_type: 'CREDIT_MEMO',
        doc_no: external_id,
        corrected_doc_no: 'OLD-001',
        ...over,
      });
    const job = await correctionDocs.dryRun([
      memo('CM-1'),
      memo('CM-LOST', { corrected_doc_no: 'NOPE-9' }),
      memo('CM-OTHER-COMPANY', { legal_entity_code: 'seller-b' }),
      legacyDocRecord(),
    ]);
    expect(job.totals).toMatchObject({ create: 4, error: 0 });
    const warned = (await correctionDocs.rowsOf(job.id))
      .filter((row) =>
        row.warnings?.some(
          (w: { code: string }) =>
            w.code === 'IMPORT_UNKNOWN_CORRECTED_DOCUMENT',
        ),
      )
      .map((row) => row.external_id);
    expect(warned.sort()).toEqual(['CM-LOST', 'CM-OTHER-COMPANY']);
    await correctionDocs.applyJob(job.id);

    const stored = await suite.prisma.legacyDocument.findMany({
      where: { tenant_id: suite.tenant.tenantId },
    });
    const idOf = (external_id: string) =>
      stored.find((row) => row.external_id === external_id)!.id;
    const detail = async (external_id: string) =>
      (await get(`/legacy-documents/${idOf(external_id)}`).expect(200)).body;

    expect((await detail('H001')).credited_by).toEqual([
      { id: idOf('CM-1'), doc_no: 'CM-1' },
    ]);
    expect((await detail('CM-1')).corrected_document).toEqual({
      id: idOf('H001'),
      doc_no: 'OLD-001',
    });
    expect(await detail('CM-LOST')).toMatchObject({
      corrected_doc_no: 'NOPE-9',
      corrected_document: null,
    });
    expect((await detail('CM-OTHER-COMPANY')).corrected_document).toBeNull();

    // The same numbers from another source system stay apart.
    const template = stored.find((row) => row.external_id === 'H001')!;
    const { id: _id, created_at: _createdAt, payload_json, ...copy } = template;
    const foreign = await suite.prisma.legacyDocument.create({
      data: {
        ...copy,
        source_system: 'another-source',
        payload_json: payload_json as object,
      },
    });
    const foreignDetail = await get(`/legacy-documents/${foreign.id}`).expect(
      200,
    );
    expect(foreignDetail.body.credited_by).toEqual([]);
  });

  it('WHEN the company is German THEN invoices are kept 8 and orders 6 years', async () => {
    await suite.prisma.legalEntity.updateMany({
      where: { tenant_id: suite.tenant.tenantId },
      data: { country_iso: 'DE' },
    });
    await docs.applyJob((await docs.dryRun([legacyDocRecord()])).id);
    await serviceOrders.applyJob(
      (
        await serviceOrders.dryRun([
          legacyDocRecord({
            external_id: 'S001',
            doc_no: 'ORD-001',
            doc_type: 'SERVICE_ORDER',
          }),
        ])
      ).id,
    );
    const stored = await suite.prisma.legacyDocument.findMany({
      where: { tenant_id: suite.tenant.tenantId },
      orderBy: { doc_no: 'asc' },
    });
    expect(
      stored.map(
        (d) => d.retain_until.getUTCFullYear() - d.doc_date.getUTCFullYear(),
      ),
    ).toEqual([8, 6]);
  });

  it('applies the limit 99999999.99 and reports larger totals as error rows', async () => {
    const totals = (external_id: string, amount: string) =>
      legacyDocRecord({
        external_id,
        net_total: amount,
        vat_total: '0.00',
        gross_total: amount,
        vat_breakdown: JSON.stringify([
          {
            tax_code: 'VAT0',
            vat_rate: '0.00',
            vat_note: null,
            net: amount,
            vat: '0.00',
            gross: amount,
          },
        ]),
      });
    const job = await docs.dryRun([
      totals('H-MAX', '99999999.99'),
      totals('H-BIG', '999999999999.00'),
    ]);
    expect(job.totals).toMatchObject({ create: 1, error: 1 });
    const [, big] = await docs.rowsOf(job.id);
    expect(big.errors).toContainEqual(
      expect.objectContaining({
        code: 'IMPORT_AMOUNT_OUT_OF_RANGE',
        field: 'gross_total',
      }),
    );
    await docs.applyJob(job.id);
    const stored = await suite.prisma.legacyDocument.findMany({
      where: { tenant_id: suite.tenant.tenantId },
    });
    expect(stored.map((d) => d.gross_total.toFixed(2))).toEqual([
      '99999999.99',
    ]);
  });

  it('stores negative totals exactly and warns about the sign (AUT-4310)', async () => {
    const amounts = { net: '-100.00', vat: '-20.00', gross: '-120.00' };
    const record = legacyDocRecord({
      net_total: amounts.net,
      vat_total: amounts.vat,
      gross_total: amounts.gross,
      vat_breakdown: JSON.stringify([
        { tax_code: 'VAT20', vat_rate: '20.00', vat_note: null, ...amounts },
      ]),
    });
    // Written by hand: serializeCsv prefixes a minus with a quote character against CSV injection.
    const headers = Object.keys(LEGACY_DOC_MAPPING);
    const cells = headers.map(
      (header) => `"${(record[header] ?? '').replaceAll('"', '""')}"`,
    );
    const job = await docs.dryRun(
      Buffer.from(`${headers.join(';')}\n${cells.join(';')}\n`, 'utf8'),
    );
    expect(job.totals).toMatchObject({ create: 1, error: 0 });
    const [row] = await docs.rowsOf(job.id);
    expect(row.warnings).toContainEqual(
      expect.objectContaining({ code: 'IMPORT_LEGACY_NEGATIVE_TOTAL' }),
    );
    await docs.applyJob(job.id);
    const stored = await suite.prisma.legacyDocument.findFirstOrThrow({
      where: { tenant_id: suite.tenant.tenantId, external_id: 'H001' },
    });
    expect(
      [stored.net_total, stored.vat_total, stored.gross_total].map((v) =>
        v.toFixed(2),
      ),
    ).toEqual(['-100.00', '-20.00', '-120.00']);
    const detail = await get(`/legacy-documents/${stored.id}`).expect(200);
    expect(detail.body.gross_total).toBe('-120.00');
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

  it('reports a changed doc_type as a conflict instead of creating a second record', async () => {
    await importHistory();
    const job = await serviceOrders.dryRun([
      legacyDocRecord({ doc_type: 'SERVICE_ORDER' }),
    ]);
    const [row] = await serviceOrders.rowsOf(job.id);
    expect(row.action).toBe('ERROR');
    expect(row.errors?.map((e: { code: string }) => e.code)).toEqual([
      'IMPORT_EVIDENCE_IMMUTABLE',
    ]);
    expect(
      await suite.prisma.legacyDocument.count({
        where: { tenant_id: suite.tenant.tenantId, external_id: 'H001' },
      }),
    ).toBe(1);
  });

  it('keeps open items of the open-item import out of the history API', async () => {
    const doc = await importHistory();
    const tenantId = suite.tenant.tenantId;
    const entity = await suite.prisma.legalEntity.create({
      data: {
        tenant_id: tenantId,
        name: 'Synthetic Legal Entity',
        country_iso: 'AT',
      },
    });
    const run = await suite.prisma.migrationRun.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: entity.id,
        source_system: SOURCE,
        name: 'Synthetic migration',
        cutover_date: doc.doc_date,
        manifest_json: {},
        manifest_sha256: '0'.repeat(64),
      },
    });
    const open = await suite.prisma.legacyDocument.create({
      data: {
        tenant_id: tenantId,
        source_system: SOURCE,
        external_id: 'OPEN-1',
        migration_run_id: run.id,
        doc_type: 'OPEN_ITEM',
        origin: 'PRIOR_SYSTEM',
        doc_no: 'OPEN-DOC-1',
        doc_date: doc.doc_date,
        currency: 'EUR',
        net_total: 10,
        vat_total: 2,
        gross_total: 12,
        remaining_amount: 12,
        payload_json: {},
        payload_sha256: '0'.repeat(64),
        retain_until: doc.retain_until,
        import_job_id: doc.import_job_id,
      },
    });
    const list = await get('/legacy-documents').expect(200);
    expect(list.body.data.map((d: { doc_no: string }) => d.doc_no)).toEqual([
      'OLD-001',
    ]);
    await get(`/legacy-documents/${open.id}`).expect(404);
    await get(`/legacy-documents/${open.id}/pdf`).expect(404);
    await request(suite.app.getHttpServer())
      .patch(`/api/legacy-documents/${open.id}/legal-hold`)
      .set('Authorization', `Bearer ${suite.token}`)
      .send({ legal_hold: true })
      .expect(404);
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
    const tech = await roleToken('TECH');
    for (const path of [
      '/legacy-documents',
      `/legacy-documents/${doc.id}`,
      `/legacy-documents/${doc.id}/pdf`,
    ]) {
      await get(path, tech).expect(403);
    }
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

  describe('manifest control sums per year-month', () => {
    const headers = Object.keys(LEGACY_DOC_MAPPING);
    const yearMonth = legacyDocRecord().doc_date.slice(0, 7);
    const rows = [
      legacyDocRecord(),
      legacyDocRecord({ external_id: 'H002', doc_no: 'OLD-002' }),
    ];

    function uploadWithControl(net: string) {
      const csv = Buffer.from(
        serializeCsv(
          headers,
          rows.map((row) => headers.map((header) => row[header] ?? '')),
          ';',
        ),
        'utf8',
      );
      const manifest = {
        ...FIXTURE_MANIFEST,
        files: [
          {
            name: 'legacy_documents.csv',
            sha256: createHash('sha256').update(csv).digest('hex'),
            row_count: rows.length,
          },
        ],
        control_totals: {
          ...FIXTURE_MANIFEST.control_totals,
          counts_by_type: { legacy_documents: rows.length },
          stock_value: null,
          domain_counts: {
            ...FIXTURE_MANIFEST.control_totals.domain_counts,
            legacy_documents: {
              INVOICE: rows.length,
              CREDIT_MEMO: 0,
              SERVICE_ORDER: 0,
              QUOTE: 0,
              WARRANTY_CLAIM: 0,
              SERVICE_CONTRACT: 0,
              TYRE_ORDER: 0,
              VEHICLE_HISTORY_SUMMARY: 0,
            },
          },
          document_totals: [
            {
              year_month: yearMonth,
              doc_type: 'INVOICE',
              row_count: rows.length,
              net,
              vat: '40.00',
              gross: '240.00',
            },
          ],
        },
      };
      return request(suite.app.getHttpServer())
        .post('/api/imports')
        .set('Authorization', `Bearer ${suite.token}`)
        .field('entityType', 'LEGACY_INVOICE')
        .field('sourceSystem', SOURCE)
        .field('mapping', JSON.stringify(LEGACY_DOC_MAPPING))
        .field('options', JSON.stringify({ migration_manifest: manifest }))
        .attach('file', csv, 'legacy_documents.csv');
    }

    it('reports the year-month totals with a zero difference when they match', async () => {
      const response = await uploadWithControl('200.00');
      expect(response.status).toBe(201);
      expect(response.body.totals.document_totals).toEqual([
        {
          year_month: yearMonth,
          doc_type: 'INVOICE',
          row_count: 2,
          net: '200.00',
          vat: '40.00',
          gross: '240.00',
          control: {
            row_count: 2,
            net: '200.00',
            vat: '40.00',
            gross: '240.00',
          },
          difference: { row_count: 0, net: '0.00', vat: '0.00', gross: '0.00' },
        },
      ]);
    });

    it('shows the difference in the report when a control sum is off', async () => {
      const response = await uploadWithControl('210.00').expect(201);
      const [bucket] = response.body.totals.document_totals;
      expect(bucket.net).toBe('200.00');
      expect(bucket.control.net).toBe('210.00');
      expect(bucket.difference).toEqual({
        row_count: 0,
        net: '-10.00',
        vat: '0.00',
        gross: '0.00',
      });
    });
  });
});
