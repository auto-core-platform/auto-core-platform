import request from 'supertest';
import type { DryRunRowResult } from '../../src/import/import.types.js';
import {
  LINE_HEADERS,
  ORDER_HEADERS,
  TASK_HEADERS,
} from '../../src/import/open-workshop-order-import.fixture.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';
import {
  createImportTestClient,
  setupImportE2eSuite,
} from './import-e2e-suite.js';

export const SOURCE = 'legacy-dms';

/** Lines with this text cannot be written while `withCollidingLines` runs: the database reports a conflict each time. */
export const COLLIDING_LINE = 'AUT-631 colliding line';

export async function withCollidingLines(
  prisma: PrismaService,
  action: () => Promise<void>,
): Promise<void> {
  await prisma.$executeRawUnsafe(
    `CREATE OR REPLACE FUNCTION aut631_collide() RETURNS trigger LANGUAGE plpgsql AS
     $f$ BEGIN RAISE EXCEPTION 'collision' USING ERRCODE = '40001'; END $f$`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE TRIGGER aut631_collide BEFORE INSERT ON "workshop_task_line_items"
     FOR EACH ROW WHEN (NEW.description = '${COLLIDING_LINE}') EXECUTE FUNCTION aut631_collide()`,
  );
  try {
    await action();
  } finally {
    await prisma.$executeRawUnsafe('DROP FUNCTION aut631_collide() CASCADE');
  }
}

export const codes = (
  row: Pick<DryRunRowResult, 'action' | 'errors' | 'warnings'>,
) => ({
  action: row.action,
  errors: row.errors.map((issue) => issue.code),
  warnings: row.warnings.map((issue) => issue.code),
});

/** App, import clients and the master data the canonical order rows point at. */
export function setupOpenOrderImportSuite(prefix: string) {
  const suite = setupImportE2eSuite(prefix);
  const client = (
    entityType: Parameters<typeof createImportTestClient>[1]['entityType'],
    headers: string[],
  ) =>
    createImportTestClient(suite, {
      entityType,
      sourceSystem: SOURCE,
      headers,
      auditEntityTypes: [
        'WorkshopOrder',
        'WorkshopTask',
        'WorkshopTaskLineItem',
      ],
    });
  const orders = client('OPEN_WORKSHOP_ORDER', ORDER_HEADERS);
  const tasks = client('OPEN_WORKSHOP_ORDER', TASK_HEADERS);
  const lines = client('OPEN_WORKSHOP_ORDER', LINE_HEADERS);
  const customers = client('CUSTOMER', [
    'external_id',
    'type',
    'company_name',
    'address_street',
    'address_zip',
    'address_city',
  ]);
  const vehicles = client('VEHICLE', [
    'external_id',
    'vin',
    'make',
    'model',
    'year',
    'mileage',
  ]);
  const operations = client('LABOR_OPERATION', [
    'external_id',
    'code',
    'description',
    'standard_aw',
    'hourly_rate',
  ]);
  const parts = client('PART', [
    'external_id',
    'sku',
    'name',
    'unit',
    'cost_price',
    'retail_price',
  ]);

  const tenant = () => ({ tenant_id: suite.tenant.tenantId });

  async function run(
    importer: typeof orders,
    rows: Parameters<typeof orders.dryRun>[0],
    options: Parameters<typeof orders.dryRun>[1] = {},
  ) {
    const job = await importer.dryRun(rows, options);
    const planned = await importer.rowsOf(job.id);
    const applied = await importer.applyJob(job.id);
    return { job, planned, applied, rows: await importer.rowsOf(job.id) };
  }

  const entityId = async (externalId: string) => {
    const mapping = (await orders.mappings()).find(
      (row) => row.external_id === externalId,
    );
    return mapping!.entity_id;
  };

  const loadOrder = async (externalId: string) =>
    suite.prisma.workshopOrder.findFirstOrThrow({
      where: { ...tenant(), id: await entityId(externalId) },
      include: {
        tasks: {
          orderBy: { sequence: 'asc' },
          include: {
            line_items: {
              orderBy: { createdAt: 'asc' },
              include: { parts_reservations: true },
            },
          },
        },
        estimates: { include: { versions: true } },
      },
    });

  const getOrder = (id: string, bearer = suite.token) =>
    request(suite.app.getHttpServer())
      .get(`/api/workshop/orders/${id}`)
      .set('Authorization', `Bearer ${bearer}`);

  const customerId = async (externalId: string) =>
    (await customers.mappings()).find((row) => row.external_id === externalId)!
      .entity_id;

  /** Split invoicing on, warranty and goodwill billed to C002, labor there at 80.00 per hour. */
  async function configurePayers() {
    await suite.prisma.financeSettings.upsert({
      where: tenant(),
      create: {
        ...tenant(),
        workshop_order_prefix: 'WO-',
        split_invoicing_enabled: true,
      },
      update: { split_invoicing_enabled: true },
    });
    const group = await suite.prisma.laborPriceGroup.create({
      data: { ...tenant(), code: 'HST', name: 'Hersteller', hourly_rate: 80 },
    });
    const payer = await customerId('C002');
    for (const cost_bearer of ['WARRANTY', 'GOODWILL'] as const) {
      await suite.prisma.costBearerPayer.create({
        data: {
          ...tenant(),
          cost_bearer,
          payer_customer_id: payer,
          labor_price_group_id: group.id,
        },
      });
    }
  }

  const cancel = (id: string) =>
    request(suite.app.getHttpServer())
      .post(`/api/workshop/orders/${id}/cancel`)
      .set('Authorization', `Bearer ${suite.token}`)
      .send({ reason: 'DUPLICATE' });

  beforeEach(async () => {
    const address = {
      type: 'COMPANY',
      address_street: 'Testgasse 1',
      address_zip: '1010',
      address_city: 'Wien',
    };
    await run(customers, [
      { ...address, external_id: 'C001', company_name: 'Alpha GmbH' },
      { ...address, external_id: 'C002', company_name: 'Beta Leasing GmbH' },
      { external_id: 'C003', type: 'COMPANY', company_name: 'Gamma GmbH' },
    ]);
    await run(
      vehicles,
      ['V001', 'V002', 'V003', 'V004'].map((id, index) => ({
        external_id: id,
        vin: `TESTVN0000000000${index + 1}`,
        make: 'Testmarke',
        model: 'Modell A',
        year: '2020',
        mileage: '9000',
      })),
    );
    await run(operations, [
      {
        external_id: 'OP001',
        code: 'TM-1000',
        description: 'Service',
        standard_aw: '10',
        hourly_rate: '100',
      },
    ]);
    await run(parts, [
      {
        external_id: 'P001',
        sku: 'FIL-1',
        name: 'Ölfilter',
        unit: 'pcs',
        cost_price: '5',
        retail_price: '10',
      },
    ]);
  });

  /** Bin with `onHand` pieces of the line's part, and a tote to pick into. */
  async function seedStock(
    order: Awaited<ReturnType<typeof loadOrder>>,
    onHand: number,
  ) {
    const site = { ...tenant(), site_id: order.site_id! };
    const [bin, tote] = await Promise.all(
      (['bin', 'staging_tote'] as const).map((type) =>
        suite.prisma.storageLocation.create({
          data: { ...site, code: `AUT631-${type}`, name: type, type },
        }),
      ),
    );
    await suite.prisma.inventoryStock.create({
      data: {
        ...site,
        catalog_item_id: order.tasks[0].line_items[0].catalog_item_id!,
        location_id: bin.id,
        quantity_on_hand: onHand,
      },
    });
    return { bin, tote };
  }

  return {
    seedStock,
    suite,
    orders,
    tasks,
    lines,
    customers,
    vehicles,
    tenant,
    run,
    entityId,
    loadOrder,
    getOrder,
    customerId,
    configurePayers,
    cancel,
  };
}
