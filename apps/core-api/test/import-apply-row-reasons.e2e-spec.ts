import request from 'supertest';
import { toRowApplyError } from '../src/import/import-apply.errors.js';
import {
  createImportTestClient,
  setupImportE2eSuite,
} from './helpers/import-e2e-suite.js';
import { createTenantAwarePrisma } from './tenant-test-utils.js';

const SOURCE = 'synthetic-reasons';
const HEADERS = [
  'external_id',
  'code',
  'description',
  'standard_aw',
  'hourly_rate',
  'make',
];

function laborRow(no: number): Record<string, string> {
  return {
    external_id: `LAB-${no}`,
    code: `SYN-${no}`,
    description: 'Synthetic operation',
    standard_aw: '1,0',
    hourly_rate: '85,00',
    make: 'Synthetic',
  };
}

describe('Import apply row reasons (e2e)', () => {
  const suite = setupImportE2eSuite('aut4304-reasons');
  const { dryRun, applyJob, rowsOf, errorsCsv, expectForbidden } =
    createImportTestClient(suite, {
      entityType: 'LABOR_OPERATION',
      sourceSystem: SOURCE,
      headers: HEADERS,
      auditEntityTypes: ['LaborOperation'],
    });

  beforeEach(async () => {
    await createTenantAwarePrisma(
      suite.basePrisma,
      suite.tenant.tenantId,
    ).importSource.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        key: SOURCE,
        label: 'Synthetic',
      },
    });
  });

  it('WHEN a brand exists under another spelling THEN the rows, the job and the CSV name that reason', async () => {
    // Same name, other stored key: the import looks up the key and then collides on the name.
    await suite.prisma.brand.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        name: 'Synthetic',
        normalized_name: 'synthetic-other-key',
      },
    });
    const job = await dryRun([laborRow(1), laborRow(2)]);
    const applied = await applyJob(job.id);

    expect(applied.totals).toMatchObject({ create: 0, error: 2 });
    expect(applied.failed_reasons).toEqual([
      { code: 'IMPORT_BRAND_CONFLICT', field: 'make', count: 2 },
    ]);
    const rows = await rowsOf(job.id);
    expect(rows[0].errors).toEqual([
      {
        code: 'IMPORT_BRAND_CONFLICT',
        field: 'make',
        message: 'Brand already exists under a different spelling',
      },
    ]);
    expect(JSON.stringify([applied, rows])).not.toMatch(
      /brands_|prisma|constraint|synthetic-other-key/i,
    );
    const csv = await errorsCsv(job.id);
    expect(csv).toContain('IMPORT_BRAND_CONFLICT');
    expect(csv).toMatch(/;make;[^;]*(spelling|Schreibweise)[^;]*;/);
    await expectForbidden(job.id, [laborRow(3)], 'SALES');
    // The grouped reasons come with the job read, which is closed to that role too.
    await request(suite.app.getHttpServer())
      .get(`/api/imports/${job.id}`)
      .set('Authorization', `Bearer ${suite.token}`)
      .expect(403);
  });

  it('WHEN the database refuses a duplicate, a missing reference or a check THEN each has its own code', async () => {
    const tenantId = suite.tenant.tenantId;
    const data = {
      tenant_id: tenantId,
      description: 'Synthetic',
      standard_aw: 10,
      hourly_rate: 85,
    };
    await suite.prisma.laborOperation.create({
      data: { ...data, code: 'TAKEN' },
    });
    const failure = async (write: () => Promise<unknown>) =>
      write().then(
        () => {
          throw new Error('The database accepted the row');
        },
        (error: unknown) => toRowApplyError(error, { code: 'code' }),
      );

    await expect(
      failure(() =>
        suite.prisma.laborOperation.create({
          data: { ...data, code: 'TAKEN' },
        }),
      ),
    ).resolves.toMatchObject({
      code: 'IMPORT_DUPLICATE_VALUE',
      field: 'code',
    });
    await expect(
      failure(() =>
        suite.prisma.laborOperation.create({
          data: { ...data, code: 'NO-BRAND', make_brand_id: 2_000_000_000 },
        }),
      ),
    ).resolves.toMatchObject({ code: 'IMPORT_REFERENCE_INVALID' });
    await expect(
      failure(() =>
        suite.prisma.laborOperation.create({
          data: { ...data, code: 'NEGATIVE', fixed_price_net: -1 },
        }),
      ),
    ).resolves.toEqual({
      code: 'IMPORT_VALUE_NOT_ALLOWED',
      message: 'A value is not allowed',
    });
  });
});
