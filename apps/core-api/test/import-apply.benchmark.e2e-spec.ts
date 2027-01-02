import { ImportEntityType } from '@prisma/client';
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

/** Rows per file. `BENCH_IMPORT_ROWS` sets another size for a local run. */
const ROWS = Number(process.env.BENCH_IMPORT_ROWS ?? 5_000);
const SOURCE = 'bench-source';

const numbered = (prefix: string, index: number) =>
  `${prefix}${String(index).padStart(7, '0')}`;

describe('Import apply speed benchmark (AUT-4308)', () => {
  const suite = setupImportE2eSuite('aut4308-bench');
  const customerHeaders = ['external_id', 'type', 'first_name', 'last_name'];
  const customers = createImportTestClient(suite, {
    entityType: ImportEntityType.CUSTOMER,
    sourceSystem: SOURCE,
    headers: customerHeaders,
    auditEntityTypes: ['Customer'],
  });
  const documents = createImportTestClient(suite, {
    entityType: ImportEntityType.LEGACY_INVOICE,
    sourceSystem: SOURCE,
    headers: Object.keys(LEGACY_DOC_MAPPING),
    auditEntityTypes: ['LegacyDocument'],
  });
  const lines = createImportTestClient(suite, {
    entityType: ImportEntityType.LEGACY_INVOICE,
    sourceSystem: SOURCE,
    headers: Object.keys(LEGACY_LINE_MAPPING),
    auditEntityTypes: ['LegacyDocument'],
  });

  beforeEach(async () => {
    await createTenantAwarePrisma(
      suite.basePrisma,
      suite.tenant.tenantId,
    ).importSource.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        key: SOURCE,
        label: 'Benchmark',
      },
    });
  });

  async function timedApply(
    name: string,
    client: ReturnType<typeof createImportTestClient>,
    records: Record<string, string>[],
  ) {
    const job = await client.dryRun(records);
    const startedAt = Date.now();
    const applied = await client.applyJob(job.id);
    const seconds = (Date.now() - startedAt) / 1000;
    console.log(
      `AUT-4308 ${name}: ${records.length} rows in ${seconds.toFixed(1)} s = ${Math.round(records.length / seconds)} rows/s`,
    );
    expect(applied.totals).toMatchObject({ create: records.length, error: 0 });
  }

  it('WHEN customers, legacy documents and lines are applied THEN every row is created and the speed is logged', async () => {
    await timedApply(
      'customers',
      customers,
      Array.from({ length: ROWS }, (_, i) => ({
        external_id: numbered('C', i),
        type: 'PRIVATE',
        first_name: 'Bench',
        last_name: numbered('Kunde', i),
      })),
    );
    await timedApply(
      'legacy documents',
      documents,
      Array.from({ length: ROWS }, (_, i) =>
        legacyDocRecord({
          external_id: numbered('H', i),
          doc_no: numbered('OLD-', i),
        }),
      ),
    );
    await timedApply(
      'legacy lines',
      lines,
      Array.from({ length: ROWS }, (_, i) =>
        legacyLineRecord({
          external_id: numbered('HL', i),
          document_external_id: numbered('H', i),
        }),
      ),
    );
    // Below the time limit of the nightly benchmark job, which runs every suite.
  }, 300_000);
});
