import {
  createImportTestClient,
  setupImportE2eSuite,
} from './helpers/import-e2e-suite.js';

const SOURCE = 'synthetic-import';

describe('Customer import of a company without a contact person (AUT-2994, e2e)', () => {
  const suite = setupImportE2eSuite('aut2994-company');
  const customers = createImportTestClient(suite, {
    entityType: 'CUSTOMER',
    sourceSystem: SOURCE,
    headers: ['external_id', 'type', 'company_name', 'first_name', 'last_name'],
    auditEntityTypes: ['Customer'],
  });

  beforeEach(async () => {
    await suite.prisma.importSource.create({
      data: {
        tenant_id: suite.tenant.tenantId,
        key: SOURCE,
        label: 'Company import',
      },
    });
  });

  const row = (external_id: string, first_name = '', last_name = '') => ({
    external_id,
    type: 'COMPANY',
    company_name: `${external_id} KG`,
    first_name,
    last_name,
  });

  it('stores no names without a contact person and keeps a real one', async () => {
    const job = await customers.dryRun([
      row('ALONE'),
      row('WITH', 'Eva', 'Berger'),
    ]);
    expect(job.totals).toMatchObject({ create: 2, error: 0 });
    await customers.applyJob(job.id);

    const stored = await suite.prisma.customer.findMany({
      where: { tenant_id: suite.tenant.tenantId },
      select: { company_name: true, first_name: true, last_name: true },
      orderBy: { company_name: 'asc' },
    });
    expect(stored).toEqual([
      { company_name: 'ALONE KG', first_name: '', last_name: '' },
      { company_name: 'WITH KG', first_name: 'Eva', last_name: 'Berger' },
    ]);
  });
});
