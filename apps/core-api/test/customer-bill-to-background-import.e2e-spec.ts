import { AuthService } from '../src/auth/auth.service.js';
import { setupBackgroundImportSuite } from './helpers/background-import-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';

const HEADERS = [
  'external_id',
  'type',
  'first_name',
  'last_name',
  'email',
  'bill_to_external_id',
];

function row(externalId: string, billTo = '', email = ''): string[] {
  return [externalId, 'PRIVATE', 'Synthetic', externalId, email, billTo];
}

describe('Customer import bill-to across background batches (AUT-4317, e2e)', () => {
  const background = setupBackgroundImportSuite();
  let tenant: Awaited<ReturnType<typeof createTestTenant>>;
  let token: string;

  beforeAll(async () => {
    tenant = await createTestTenant(background.prisma, 'aut4317-bill-to');
    token = createTestAuthToken(background.app.get(AuthService), tenant);
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(background.prisma, tenant.tenantId);
    await background.close();
  });

  const prisma = () =>
    createTenantAwarePrisma(background.prisma, tenant.tenantId);

  async function importInBackground(sourceSystem: string, rows: string[][]) {
    await prisma().importSource.createMany({
      skipDuplicates: true,
      data: {
        tenant_id: tenant.tenantId,
        key: sourceSystem,
        label: sourceSystem,
      },
    });
    return background.dryRun(tenant, token, {
      entityType: 'CUSTOMER',
      sourceSystem,
      headers: HEADERS,
      rows,
    });
  }

  async function warningCodesById(jobId: string) {
    const rows = await prisma().importJobRow.findMany({
      where: { import_job_id: jobId },
    });
    return Object.fromEntries(
      rows.map((r) => [
        r.external_id,
        ((r.warnings_json ?? []) as { code: string }[]).map((w) => w.code),
      ]),
    );
  }

  const apply = (jobId: string) => background.apply(tenant, token, jobId);

  async function billToOf(lastNames: string[]) {
    const customers = await prisma().customer.findMany({
      where: { tenant_id: tenant.tenantId },
      select: { id: true, last_name: true, default_bill_to_customer_id: true },
    });
    const nameById = new Map(customers.map((c) => [c.id, c.last_name]));
    return Object.fromEntries(
      customers
        .filter((c) => lastNames.includes(c.last_name))
        .map((c) => [
          c.last_name,
          nameById.get(c.default_bill_to_customer_id ?? '') ?? null,
        ]),
    );
  }

  describe('payer and customer in different batches', () => {
    let warnings: Record<string, string[]>;
    let billTo: Record<string, string | null>;

    beforeAll(async () => {
      const jobId = await importInBackground('batches', [
        row('PAYER-EARLY'),
        row('FILL-1'),
        row('C-LATER-PAYER', 'PAYER-LATE'),
        row('C-CHAIN', 'MIDDLE'),
        row('C-EARLIER-PAYER', 'PAYER-EARLY'),
        row('C-UNKNOWN', 'MISSING'),
        row('PAYER-LATE'),
        row('MIDDLE', 'PAYER-EARLY'),
      ]);
      warnings = await warningCodesById(jobId);
      await apply(jobId);
      billTo = await billToOf([
        'C-LATER-PAYER',
        'C-EARLIER-PAYER',
        'C-CHAIN',
        'C-UNKNOWN',
        'MIDDLE',
      ]);
    });

    it('links a payer from an earlier batch', () => {
      expect(warnings['C-EARLIER-PAYER']).toEqual([]);
      expect(billTo['C-EARLIER-PAYER']).toBe('PAYER-EARLY');
    });

    it('links a payer from a later batch', () => {
      expect(warnings['C-LATER-PAYER']).toEqual([]);
      expect(billTo['C-LATER-PAYER']).toBe('PAYER-LATE');
    });

    it('warns about a chain across batches and leaves the customer without bill-to', () => {
      expect(warnings['C-CHAIN']).toEqual(['CUSTOMER_BILL_TO_CHAIN']);
      expect(billTo['C-CHAIN']).toBeNull();
      expect(billTo.MIDDLE).toBe('PAYER-EARLY');
    });

    it('warns about a payer that is neither in the file nor in ACP', () => {
      expect(warnings['C-UNKNOWN']).toEqual([
        'CUSTOMER_BILL_TO_EXTERNAL_ID_UNKNOWN',
      ]);
      expect(billTo['C-UNKNOWN']).toBeNull();
    });

    it('finds a payer that only ACP knows from an earlier import', async () => {
      const jobId = await importInBackground('batches', [
        row('C-ACP-FILL-1'),
        row('C-ACP-FILL-2'),
        row('C-ACP-PAYER', 'PAYER-EARLY'),
      ]);
      expect((await warningCodesById(jobId))['C-ACP-PAYER']).toEqual([]);
    });
  });

  it('keeps the payer link when a row is planned again after a reconcile', async () => {
    const shared = 'shared@example.com';
    const jobId = await importInBackground('reconcile', [
      row('R-FIRST', '', shared),
      row('R-FILL-1'),
      row('R-FILL-2'),
      row('R-REPLANNED', 'R-PAYER', shared),
      row('R-FILL-3'),
      row('R-PAYER'),
    ]);

    const replanned = await prisma().importJobRow.findFirst({
      where: { import_job_id: jobId, external_id: 'R-REPLANNED' },
    });
    // Only a reconcile can see that row 1 already holds the e-mail.
    expect(JSON.stringify(replanned?.warnings_json)).toContain('EMAIL');
    expect(JSON.stringify(replanned?.warnings_json)).not.toContain('BILL_TO');
    expect(replanned?.normalized_json).toMatchObject({
      bill_to_external_id: 'R-PAYER',
    });
    await apply(jobId);
    expect(await billToOf(['R-REPLANNED'])).toEqual({
      'R-REPLANNED': 'R-PAYER',
    });
  });
});
