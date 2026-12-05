import {
  createImportTestClient,
  setupImportE2eSuite,
} from './helpers/import-e2e-suite.js';
import { createTenantAwarePrisma } from './tenant-test-utils.js';

const SOURCE = 'synthetic-import';
const HEADERS = [
  'external_id',
  'type',
  'first_name',
  'last_name',
  'bill_to_external_id',
];

function row(
  externalId: string,
  billTo = '',
  lastName = externalId,
): Record<string, string> {
  return {
    external_id: externalId,
    type: 'PRIVATE',
    first_name: 'Synthetic',
    last_name: lastName,
    bill_to_external_id: billTo,
  };
}

describe('Customer import bill-to second pass (AUT-1171, e2e)', () => {
  const suite = setupImportE2eSuite('aut1171-bill-to');
  const customers = createImportTestClient(suite, {
    entityType: 'CUSTOMER',
    sourceSystem: SOURCE,
    headers: HEADERS,
    auditEntityTypes: ['Customer'],
  });

  beforeEach(async () => {
    for (const t of [suite.tenant, suite.otherTenant]) {
      await createTenantAwarePrisma(
        suite.basePrisma,
        t.tenantId,
      ).importSource.create({
        data: { tenant_id: t.tenantId, key: SOURCE, label: 'Synthetic Import' },
      });
    }
  });

  async function billToByLastName() {
    const stored = await suite.prisma.customer.findMany({
      where: { tenant_id: suite.tenant.tenantId },
      select: {
        id: true,
        last_name: true,
        default_bill_to_customer_id: true,
      },
    });
    const byId = new Map(stored.map((c) => [c.id, c.last_name]));
    return Object.fromEntries(
      stored.map((c) => [
        c.last_name,
        c.default_bill_to_customer_id
          ? byId.get(c.default_bill_to_customer_id)
          : null,
      ]),
    );
  }

  it('links a payer that comes later in the file and one that comes earlier', async () => {
    const job = await customers.dryRun([
      row('C-EARLY', 'PAYER-LATE'),
      row('PAYER-LATE'),
      row('PAYER-FIRST'),
      row('C-LATE', 'PAYER-FIRST'),
    ]);
    expect(job.totals).toMatchObject({ create: 4, error: 0 });
    await customers.applyJob(job.id);

    expect(await billToByLastName()).toEqual({
      'C-EARLY': 'PAYER-LATE',
      'PAYER-LATE': null,
      'PAYER-FIRST': null,
      'C-LATE': 'PAYER-FIRST',
    });
  });

  it('imports a customer with an unknown bill-to id and warns on the row', async () => {
    const job = await customers.dryRun([row('C-1', 'MISSING')]);
    const [only] = await customers.rowsOf(job.id);
    expect(only.action).toBe('CREATE');
    expect(only.warnings).toEqual([
      expect.objectContaining({
        code: 'CUSTOMER_BILL_TO_EXTERNAL_ID_UNKNOWN',
      }),
    ]);
    await customers.applyJob(job.id);
    expect(await billToByLastName()).toEqual({ 'C-1': null });
  });

  it('rejects a customer as its own bill-to', async () => {
    const job = await customers.dryRun([row('C-1', 'C-1')]);
    const [only] = await customers.rowsOf(job.id);
    expect(only.action).toBe('ERROR');
    expect(only.errors).toEqual([
      expect.objectContaining({ code: 'CUSTOMER_BILL_TO_SELF' }),
    ]);
  });
});
