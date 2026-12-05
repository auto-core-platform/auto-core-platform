import {
  createImportTestClient,
  setupImportE2eSuite,
} from './helpers/import-e2e-suite.js';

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
    await suite.prisma.importSource.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        key: SOURCE,
        label: 'Bill-to import',
      },
    });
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

  it.each([
    ['update_existing is off', { update_existing: false }],
    ['fill_empty_only is on', { update_existing: true, fill_empty_only: true }],
  ])(
    'keeps the bill-to of an existing customer when %s and a later payer appears',
    async (_label, options) => {
      const first = await customers.dryRun([
        row('KEEP-PAYER'),
        row('C-EXISTING', 'KEEP-PAYER'),
      ]);
      await customers.applyJob(first.id);

      const second = await customers.dryRun(
        [row('C-EXISTING', 'NEW-PAYER'), row('NEW-PAYER')],
        options,
      );
      await customers.applyJob(second.id);

      expect(await billToByLastName()).toMatchObject({
        'C-EXISTING': 'KEEP-PAYER',
        'NEW-PAYER': null,
      });
    },
  );

  it('imports a bill-to chain with a row warning instead of failing the job', async () => {
    const job = await customers.dryRun([
      row('C-A', 'C-P'),
      row('C-P', 'C-Q'),
      row('C-Q'),
    ]);
    expect(job.totals).toMatchObject({ create: 3, error: 0 });
    const [first] = await customers.rowsOf(job.id);
    expect(first.warnings).toEqual([
      expect.objectContaining({ code: 'CUSTOMER_BILL_TO_CHAIN' }),
    ]);
    await customers.applyJob(job.id);

    expect(await billToByLastName()).toEqual({
      'C-A': null,
      'C-P': 'C-Q',
      'C-Q': null,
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
