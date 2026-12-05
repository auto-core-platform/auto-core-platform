import {
  createImportTestClient,
  setupImportE2eSuite,
} from './helpers/import-e2e-suite.js';
import { createTenantAwarePrisma } from './tenant-test-utils.js';

const SOURCE = 'synthetic-import';
const GROUP_HEADERS = [
  'external_id',
  'code',
  'name',
  'hourly_rate',
  'is_active',
];
const CUSTOMER_HEADERS = [
  'external_id',
  'type',
  'first_name',
  'last_name',
  'labor_price_group_code',
];

function groupRow(
  overrides: Record<string, string> = {},
): Record<string, string> {
  return {
    external_id: 'PG-001',
    code: 'SYN-CUSTOMER',
    name: 'Synthetic customer rate',
    hourly_rate: '95,50',
    is_active: 'true',
    ...overrides,
  };
}

function customerRow(
  overrides: Record<string, string> = {},
): Record<string, string> {
  return {
    external_id: 'C-001',
    type: 'PRIVATE',
    first_name: 'Synthetic',
    last_name: 'Customer',
    labor_price_group_code: 'SYN-CUSTOMER',
    ...overrides,
  };
}

describe('Labor price group import (e2e)', () => {
  const suite = setupImportE2eSuite('aut1174-price-groups');
  const groups = createImportTestClient(suite, {
    entityType: 'LABOR_PRICE_GROUP',
    sourceSystem: SOURCE,
    headers: GROUP_HEADERS,
    auditEntityTypes: ['LaborPriceGroup'],
  });
  const customers = createImportTestClient(suite, {
    entityType: 'CUSTOMER',
    sourceSystem: SOURCE,
    headers: CUSTOMER_HEADERS,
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

  function tenantGroups(tenantId = suite.tenant.tenantId) {
    return createTenantAwarePrisma(
      suite.basePrisma,
      tenantId,
    ).laborPriceGroup.findMany({
      where: { tenant_id: tenantId },
      orderBy: { code: 'asc' },
    });
  }

  it('creates groups with code, name and rate from a valid file', async () => {
    const job = await groups.dryRun([
      groupRow(),
      groupRow({
        external_id: 'PG-002',
        code: 'SYN-WARRANTY',
        name: 'Synthetic warranty rate',
        hourly_rate: '70',
        is_active: 'false',
      }),
    ]);
    expect(job.totals).toMatchObject({ rows: 2, create: 2, error: 0 });
    await groups.applyJob(job.id);

    const stored = await tenantGroups();
    expect(
      stored.map((g) => [g.code, g.name, Number(g.hourly_rate), g.is_active]),
    ).toEqual([
      ['SYN-CUSTOMER', 'Synthetic customer rate', 95.5, true],
      ['SYN-WARRANTY', 'Synthetic warranty rate', 70, false],
    ]);
    expect(await groups.mappings()).toHaveLength(2);
  });

  it('changes nothing when the same file is imported twice', async () => {
    const rows = [groupRow()];
    await groups.applyJob((await groups.dryRun(rows)).id);
    const before = await tenantGroups();
    const mappingsBefore = await groups.mappings();

    const replay = await groups.dryRun(rows, { update_existing: true });
    expect(replay.totals).toMatchObject({ create: 0, update: 0, skip: 1 });
    await groups.applyJob(replay.id);

    expect(await tenantGroups()).toEqual(before);
    expect(await groups.mappings()).toEqual(mappingsBefore);
  });

  it('keeps a group that is missing from the file', async () => {
    await groups.applyJob(
      (
        await groups.dryRun([
          groupRow(),
          groupRow({ external_id: 'PG-002', code: 'SYN-OTHER' }),
        ])
      ).id,
    );
    const next = await groups.dryRun([groupRow()], { update_existing: true });
    await groups.applyJob(next.id);
    expect((await tenantGroups()).map((g) => g.code)).toEqual([
      'SYN-CUSTOMER',
      'SYN-OTHER',
    ]);
  });

  it('never matches or touches groups of another tenant', async () => {
    const otherPrisma = createTenantAwarePrisma(
      suite.basePrisma,
      suite.otherTenant.tenantId,
    );
    const foreign = await otherPrisma.laborPriceGroup.create({
      data: {
        tenant_id: suite.otherTenant.tenantId,
        code: 'SYN-CUSTOMER',
        name: 'Foreign rate',
        hourly_rate: 10,
      },
    });
    const job = await groups.dryRun([groupRow()], { update_existing: true });
    expect(job.totals).toMatchObject({ create: 1, update: 0 });
    await groups.applyJob(job.id);

    expect(await tenantGroups()).toHaveLength(1);
    expect(
      await otherPrisma.laborPriceGroup.findFirstOrThrow({
        where: { tenant_id: suite.otherTenant.tenantId, id: foreign.id },
      }),
    ).toMatchObject({ name: 'Foreign rate' });
  });

  it('sets the price group of a customer from labor_price_group_code', async () => {
    await groups.applyJob((await groups.dryRun([groupRow()])).id);
    const [group] = await tenantGroups();

    const job = await customers.dryRun([customerRow()]);
    expect(job.totals).toMatchObject({ create: 1, error: 0 });
    await customers.applyJob(job.id);

    const stored = await suite.prisma.customer.findFirstOrThrow({
      where: { tenant_id: suite.tenant.tenantId },
    });
    expect(stored.labor_price_group_id).toBe(group.id);
  });

  it('imports a customer without group and warns for an unknown or foreign code', async () => {
    const otherPrisma = createTenantAwarePrisma(
      suite.basePrisma,
      suite.otherTenant.tenantId,
    );
    await otherPrisma.laborPriceGroup.create({
      data: {
        tenant_id: suite.otherTenant.tenantId,
        code: 'SYN-FOREIGN',
        name: 'Foreign rate',
        hourly_rate: 10,
      },
    });
    const job = await customers.dryRun([
      customerRow({ labor_price_group_code: 'SYN-UNKNOWN' }),
      customerRow({
        external_id: 'C-002',
        last_name: 'Other',
        labor_price_group_code: 'SYN-FOREIGN',
      }),
    ]);
    const rows = await customers.rowsOf(job.id);
    for (const row of rows) {
      expect(row.action).toBe('CREATE');
      expect(row.warnings).toEqual([
        expect.objectContaining({ code: 'LABOR_PRICE_GROUP_UNKNOWN' }),
      ]);
    }
    await customers.applyJob(job.id);
    const stored = await suite.prisma.customer.findMany({
      where: { tenant_id: suite.tenant.tenantId },
    });
    expect(stored).toHaveLength(2);
    expect(stored.every((c) => c.labor_price_group_id === null)).toBe(true);
  });
});
