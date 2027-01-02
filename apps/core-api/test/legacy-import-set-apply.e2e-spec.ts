import { jest } from '@jest/globals';
import { Prisma } from '@prisma/client';
import request from 'supertest';
import { ImportAuditWriter } from '../src/import/import-audit.writer.js';
import { IMPORT_SET_APPLY_BATCH_SIZE } from '../src/import/import.constants.js';
import { settleInlineImportWorkers } from '../src/import/import-dispatch.js';
import { RowByRowApplyRunner } from '../src/import/import-row-apply.runner.js';
import type { ImportJobOptionsWithWorker } from '../src/import/import-job.worker-state.js';
import { ImportWorkerOrchestration } from '../src/import/import-worker-orchestration.js';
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
import { createTenantAwarePrisma } from './tenant-test-utils.js';

const SOURCE = 'synthetic-legacy';

const numbered = (prefix: string, index: number) =>
  `${prefix}${String(index).padStart(4, '0')}`;

const documentRecords = (count: number) =>
  Array.from({ length: count }, (_, i) =>
    legacyDocRecord({
      external_id: numbered('H', i),
      doc_no: numbered('OLD-', i),
    }),
  );

describe('Legacy history written as sets (AUT-4308, e2e)', () => {
  const suite = setupImportE2eSuite('aut4308-set');
  const client = (headers: string[]) =>
    createImportTestClient(suite, {
      entityType: 'LEGACY_INVOICE',
      sourceSystem: SOURCE,
      headers,
      auditEntityTypes: ['LegacyDocument'],
    });
  const docs = client(Object.keys(LEGACY_DOC_MAPPING));
  const lines = client(Object.keys(LEGACY_LINE_MAPPING));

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
  afterEach(() => jest.restoreAllMocks());

  /** What an import left behind, without ids, times and tenant, which differ between any two imports. */
  async function snapshot(tenantId: string) {
    const prisma = createTenantAwarePrisma(suite.basePrisma, tenantId);
    const documents = await prisma.legacyDocument.findMany({
      where: { tenant_id: tenantId },
      orderBy: { external_id: 'asc' },
      include: { lines: { orderBy: { line_no: 'asc' } } },
    });
    const externalIdOf = new Map(documents.map((d) => [d.id, d.external_id]));
    const mappings = await prisma.externalIdMapping.findMany({
      where: { tenant_id: tenantId, entity_type: 'LEGACY_INVOICE' },
      orderBy: { external_id: 'asc' },
    });
    const audits = await prisma.auditLog.findMany({
      where: { tenant_id: tenantId, entity_type: 'LegacyDocument' },
    });
    const rows = await prisma.importJobRow.findMany({
      where: { tenant_id: tenantId },
    });
    const documentOf = (id: string | null) => externalIdOf.get(id ?? '');
    const byKey = <T>(values: T[]) =>
      values.map((value) => JSON.stringify(value)).sort();
    return {
      documents: documents.map(
        ({
          id: _id,
          tenant_id: _tenant,
          legal_entity_id,
          import_job_id: _job,
          created_at: _created,
          lines: documentLines,
          payload_json,
          ...document
        }) => ({
          ...document,
          linked_legal_entity: legal_entity_id !== null,
          payload_json: {
            ...(payload_json as Record<string, unknown>),
            legal_entity_id: legal_entity_id !== null,
          },
          lines: documentLines.map(
            ({
              tenant_id: _lineTenant,
              legacy_document_id: _parent,
              payload_json: linePayload,
              ...line
            }) => ({
              ...line,
              payload_json: {
                ...(linePayload as Record<string, unknown>),
                legacy_document_id: documentOf(_parent),
              },
            }),
          ),
        }),
      ),
      mappings: mappings.map((m) => [m.external_id, documentOf(m.entity_id)]),
      audits: byKey(
        audits.map((a) => {
          const { importJobId: _job, ...after } = a.after as Record<
            string,
            unknown
          >;
          return [
            documentOf(a.entity_id),
            a.action,
            a.actor_type,
            a.actor_role,
            a.source,
            a.before,
            after,
            a.diff,
          ];
        }),
      ),
      rows: byKey(
        rows.map((r) => [
          r.external_id,
          r.action,
          documentOf(r.entity_id),
          r.errors_json,
          r.warnings_json,
          r.before_snapshot_json,
          (r.normalized_json as { payload_sha256: string }).payload_sha256,
        ]),
      ),
    };
  }

  const lineRecords = [
    legacyLineRecord({
      external_id: 'HL001',
      document_external_id: 'H0000',
    }),
    legacyLineRecord({
      external_id: 'HL002',
      document_external_id: 'H0000',
      line_no: '2',
      cost_bearer_label: '',
      vat_note: 'Reverse charge',
    }),
    legacyLineRecord({
      external_id: 'HL003',
      document_external_id: 'H0001',
    }),
  ];

  /** The runner's set step; its result says whether a span was written as one set. */
  const setStep = () =>
    jest.spyOn(
      RowByRowApplyRunner.prototype as unknown as {
        applyCreateSpan: () => Promise<boolean>;
      },
      'applyCreateSpan',
    );

  it('WHEN a history file is applied as one set THEN records, mappings, audit entries, hashes and job rows equal the row-by-row path', async () => {
    const step = setStep();
    const documents = documentRecords(3);
    const documentJob = await docs.dryRun(documents);
    await docs.applyWithTotals(documentJob, { create: 3, error: 0 });
    await lines.applyWithTotals(await lines.dryRun(lineRecords), {
      create: 3,
      error: 0,
    });
    // Both files were written as sets.
    expect(await Promise.all(step.mock.results.map((r) => r.value))).toEqual([
      true,
      true,
    ]);

    // The same two files, every row through the single-row writer.
    step.mockImplementation(() => Promise.resolve(false));
    const documentsByRow = await docs.dryRun(documents, {}, suite.otherToken);
    await docs.applyJob(documentsByRow.id, suite.otherToken);
    const linesByRow = await lines.dryRun(lineRecords, {}, suite.otherToken);
    await lines.applyJob(linesByRow.id, suite.otherToken);

    const sets = await snapshot(suite.tenant.tenantId);
    const single = await snapshot(suite.otherTenant.tenantId);
    expect(sets.documents).toHaveLength(3);
    expect(sets.documents).toEqual(single.documents);
    expect(sets.mappings).toEqual(single.mappings);
    expect(sets.audits).toEqual(single.audits);
    expect(sets.rows).toEqual(single.rows);

    const undo = await request(suite.app.getHttpServer())
      .post(`/api/imports/${documentJob.id}/undo/preview`)
      .set('Authorization', `Bearer ${suite.token}`)
      .expect(200);
    // Legacy history cannot be undone, whichever path wrote it.
    expect(undo.body).toMatchObject({
      canUndo: false,
      counts: { blocked: 3, toDelete: 0, toRestore: 0, total: 3 },
    });
  });

  it('WHEN one row of a set was taken since the preview THEN only that row fails and the others are created', async () => {
    const job = await docs.dryRun(documentRecords(3));
    await docs.applyJob((await docs.dryRun([documentRecords(3)[1]])).id);
    const applied = await docs.applyJob(job.id);

    expect(applied.totals).toMatchObject({ create: 2, error: 1 });
    const errors = (await docs.rowsOf(job.id)).filter(
      (row) => row.action === 'ERROR',
    );
    expect(errors.map((row) => row.external_id)).toEqual(['H0001']);
    expect(errors[0].errors).toEqual([
      expect.objectContaining({ code: 'IMPORT_ROW_STALE' }),
    ]);
    expect(await docs.audits(job.id)).toHaveLength(2);
    expect(await docs.mappings()).toHaveLength(3);
  });

  it('WHEN rows that failed are applied again and one still fails THEN the others are created and it keeps its error', async () => {
    const refused = new Prisma.PrismaClientKnownRequestError('refused', {
      code: 'P2003',
      clientVersion: 'test',
    });
    jest
      .spyOn(ImportAuditWriter.prototype, 'writeEntityAudits')
      .mockImplementation(() => Promise.reject(refused));
    const single = jest
      .spyOn(ImportAuditWriter.prototype, 'writeEntityAudit')
      .mockImplementation(() => Promise.reject(refused));
    const job = await docs.dryRun(documentRecords(3));
    const failed = await docs.applyJob(job.id);
    expect(failed.totals).toMatchObject({ create: 0, error: 3 });

    // The cause is gone for two of the three rows.
    single.mockRestore();
    const real = ImportAuditWriter.prototype.writeEntityAudit;
    jest
      .spyOn(ImportAuditWriter.prototype, 'writeEntityAudit')
      .mockImplementation(function (
        this: ImportAuditWriter,
        ...args: Parameters<typeof real>
      ) {
        const after = args[8] as { doc_no: string };
        return after.doc_no === numbered('OLD-', 1)
          ? Promise.reject(refused)
          : real.apply(this, args);
      });
    const applied = await docs.applyJob(job.id);

    expect(applied.totals).toMatchObject({ create: 2, error: 1 });
    expect(await docs.mappings()).toHaveLength(2);
    expect(await docs.audits(job.id)).toHaveLength(2);
  });

  const total = IMPORT_SET_APPLY_BATCH_SIZE * 2 + 5;

  async function expectEveryRowOnce(jobId: string) {
    expect(
      await suite.prisma.legacyDocument.count({
        where: { tenant_id: suite.tenant.tenantId },
      }),
    ).toBe(total);
    expect(await docs.mappings()).toHaveLength(total);
    expect(await docs.audits(jobId)).toHaveLength(total);
    expect(
      await suite.prisma.importJobRow.count({
        where: {
          tenant_id: suite.tenant.tenantId,
          import_job_id: jobId,
          entity_id: null,
        },
      }),
    ).toBe(0);
  }

  const applyRequest = (jobId: string) =>
    request(suite.app.getHttpServer())
      .post(`/api/imports/${jobId}/apply`)
      .set('Authorization', `Bearer ${suite.token}`);

  it('WHEN the worker stops after a committed set THEN a restart continues without duplicates or lost rows', async () => {
    const job = await docs.dryRun(documentRecords(total));
    const handoff = jest
      .spyOn(
        ImportWorkerOrchestration.prototype,
        'continueBackgroundApplyIfNeeded',
      )
      .mockImplementationOnce(() => Promise.resolve());
    await applyRequest(job.id).expect(202);
    await settleInlineImportWorkers();
    expect(handoff).toHaveBeenCalledTimes(1);

    const where = { tenant_id: suite.tenant.tenantId, id: job.id };
    const stopped = await suite.prisma.importJob.findFirstOrThrow({ where });
    const options = stopped.options_json as ImportJobOptionsWithWorker;
    expect(stopped.status).toBe('APPLYING');
    expect(options.worker?.last_committed_apply_seq).toBe(
      IMPORT_SET_APPLY_BATCH_SIZE,
    );
    // The lease of the dead worker runs out.
    await suite.prisma.importJob.updateMany({
      where,
      data: {
        options_json: {
          ...options,
          worker: {
            ...options.worker!,
            lease_until: new Date(0).toISOString(),
          },
        },
        updatedAt: new Date(0),
      },
    });

    const applied = await docs.applyJob(job.id);

    expect(applied.totals).toMatchObject({ create: total, error: 0 });
    await expectEveryRowOnce(job.id);
  });

  it('WHEN a set fails inside its transaction THEN nothing of it stays and a second apply completes the job', async () => {
    const job = await docs.dryRun(documentRecords(total));
    const original = ImportAuditWriter.prototype.writeEntityAudits;
    let sets = 0;
    jest
      .spyOn(ImportAuditWriter.prototype, 'writeEntityAudits')
      .mockImplementation(function (
        this: ImportAuditWriter,
        ...args: Parameters<typeof original>
      ) {
        sets += 1;
        return sets === 2
          ? Promise.reject(new Error('worker lost'))
          : original.apply(this, args);
      });
    // Without Cloud Tasks the worker runs inside the request, so its failure is the answer.
    await applyRequest(job.id).expect(500);
    await settleInlineImportWorkers();

    // Only the first set committed, with its records, mappings and audit entries.
    expect(await docs.mappings()).toHaveLength(IMPORT_SET_APPLY_BATCH_SIZE);
    expect(await docs.audits(job.id)).toHaveLength(IMPORT_SET_APPLY_BATCH_SIZE);

    const applied = await docs.applyJob(job.id);

    expect(applied.totals).toMatchObject({ create: total, error: 0 });
    await expectEveryRowOnce(job.id);
  });
});
