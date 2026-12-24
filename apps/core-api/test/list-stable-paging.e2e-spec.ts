/**
 * AUT-4017: offset-paged lists sorted by a value that many rows share. Walking all
 * pages must show every row of the tenant exactly once.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  runWithTenantContext,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const ROWS = 240;
const PAGE_SIZE = 10;

type Row = { id: string };
type PageQuery = (page: number) => Record<string, string>;
type Seeded = {
  orders: string[];
  vehicles: string[];
  customers: string[];
  vendors: string[];
  employees: string[];
  salesOrders: string[];
  purchaseOrders: string[];
};

describe('Stable paging of sorted lists (AUT-4017, e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenant: TestTenantResult;
  let other: TestTenantResult;
  let bearer: string;
  let own: Seeded;
  let foreign: Seeded;

  async function seed(target: TestTenantResult, rows: number): Promise<Seeded> {
    const tenant_id = target.tenantId;
    const prisma = createTenantAwarePrisma(basePrisma, tenant_id);
    return runWithTenantContext(tenant_id, async () => {
      const site = await prisma.site.findFirstOrThrow({ where: { tenant_id } });
      const site_id = site.id;
      const createdAt = new Date();
      const ids = () => Array.from({ length: rows }, () => randomUUID());
      const seeded: Seeded = {
        orders: ids(),
        vehicles: ids(),
        customers: ids(),
        vendors: ids(),
        employees: ids(),
        salesOrders: ids(),
        purchaseOrders: ids(),
      };
      const number = (i: number) => String(i).padStart(4, '0');

      await prisma.customer.createMany({
        data: seeded.customers.map((id) => ({
          id,
          tenant_id,
          first_name: 'Anna',
          last_name: 'Gruber',
          createdAt,
        })),
      });
      await prisma.vehicle.createMany({
        data: seeded.vehicles.map((id, i) => ({
          id,
          tenant_id,
          site_id,
          customer_id: seeded.customers[i],
          make: 'VW',
          model: 'Golf',
          year: 2020,
          createdAt,
        })),
      });
      await prisma.workshopOrder.createMany({
        data: seeded.orders.map((id, i) => ({
          id,
          tenant_id,
          site_id,
          order_number: `WO-${number(i)}`,
          customer_id: seeded.customers[i],
          vehicle_id: seeded.vehicles[i],
          status: i % 2 === 0 ? 'INTAKE' : 'IN_PROGRESS',
          createdAt,
        })),
      });

      // One open part line per order puts it on the pick list.
      const part = await prisma.catalogItem.create({
        data: {
          tenant_id,
          sku: 'AUT4017-PART',
          name: 'Ölfilter',
          retail_price: 10,
        },
      });
      const tasks = seeded.orders.map((workshop_order_id) => ({
        id: randomUUID(),
        tenant_id,
        workshop_order_id,
        title: 'Service',
      }));
      await prisma.workshopTask.createMany({ data: tasks });
      await prisma.workshopTaskLineItem.createMany({
        data: tasks.map((task) => ({
          tenant_id,
          workshop_task_id: task.id,
          type: 'PART',
          catalog_item_id: part.id,
          part_execution_status: 'PENDING_PICK',
          item_no: part.sku,
          description: part.name,
          quantity: 1,
          unit_price: 10,
        })),
      });

      await prisma.vendor.createMany({
        data: seeded.vendors.map((id) => ({
          id,
          tenant_id,
          name: 'Teile AG',
          createdAt,
        })),
      });
      await prisma.employee.createMany({
        data: seeded.employees.map((id) => ({
          id,
          tenant_id,
          name: 'Lukas Hofer',
          role: 'MECHANIC',
        })),
      });
      await prisma.salesOrder.createMany({
        data: seeded.salesOrders.map((id, i) => ({
          id,
          tenant_id,
          site_id,
          order_number: `SO-${number(i)}`,
          customer_id: seeded.customers[i],
          total_amount: 10,
          createdAt,
        })),
      });
      await prisma.purchaseOrder.createMany({
        data: seeded.purchaseOrders.map((id, i) => ({
          id,
          tenant_id,
          site_id,
          order_number: `PO-${number(i)}`,
          vendor_id: seeded.vendors[i],
          createdAt,
        })),
      });
      return seeded;
    });
  }

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'aut4017');
    other = await createTestTenant(basePrisma, 'aut4017-other');
    bearer = `Bearer ${createTestAuthToken(app.get(AuthService), tenant)}`;
    own = await seed(tenant, ROWS);
    // Rows of a second tenant with the same values must never show up.
    foreign = await seed(other, PAGE_SIZE);
  }, 120_000);

  afterAll(async () => {
    for (const target of [tenant, other]) {
      await cleanupTestTenantGraph(
        createTenantAwarePrisma(basePrisma, target.tenantId),
        target.tenantId,
      );
    }
    await teardownTestApp(app, basePrisma);
  });

  async function walkAllPages(
    path: string,
    query: (page: number) => Record<string, string>,
  ): Promise<string[]> {
    const ids: string[] = [];
    for (let page = 1; page <= ROWS / PAGE_SIZE; page += 1) {
      const res = await request(app.getHttpServer())
        .get(path)
        .query(query(page))
        .set('Authorization', bearer)
        .expect(200);
      ids.push(...(res.body.data as Row[]).map((row) => row.id));
    }
    return ids;
  }

  const paged =
    (sort: Record<string, string>, sizeKey = 'pageSize') =>
    (page: number) => ({
      ...sort,
      page: String(page),
      [sizeKey]: String(PAGE_SIZE),
    });

  const expectEveryRowOnce = (ids: string[], expected: string[]) => {
    expect(ids).toHaveLength(expected.length);
    expect([...ids].sort()).toEqual([...expected].sort());
  };

  it.each(['status', 'customer', 'vehicle', 'createdAt', 'orderNo'])(
    'WHEN all pages of the workshop orders sorted by %s are read THEN every order shows exactly once',
    async (sortField) => {
      for (const sortDirection of ['asc', 'desc']) {
        const ids = await walkAllPages(
          '/api/workshop/orders',
          paged({ sortField, sortDirection }),
        );
        expectEveryRowOnce(ids, own.orders);
      }
    },
  );

  it.each([
    'status',
    'customer',
    'vehicle',
    'openedAt',
    'mechanic',
    'plate',
    'neededFrom',
  ])(
    'WHEN all pages of the pick list sorted by %s are read THEN every order shows exactly once',
    async (sortField) => {
      const ids = await walkAllPages(
        '/api/workshop/pick-list',
        paged({ sortField, sortDirection: 'asc' }),
      );
      expectEveryRowOnce(ids, own.orders);
    },
  );

  const equalValueLists: Array<[string, keyof Seeded, PageQuery]> = [
    [
      '/api/vehicles',
      'vehicles',
      paged({ sortField: 'make', sortDirection: 'asc' }),
    ],
    ['/api/customers', 'customers', paged({})],
    ['/api/employees', 'employees', paged({}, 'limit')],
  ];

  it.each(equalValueLists)(
    'WHEN all pages of %s with equal sort values are read THEN every row shows exactly once',
    async (path, key, query) => {
      expectEveryRowOnce(await walkAllPages(path, query), own[key]);
    },
  );

  const byStatus = { sortField: 'status', sortDirection: 'asc' };

  const statusOrNameLists: Array<[string, keyof Seeded, PageQuery]> = [
    [
      '/api/sales-orders',
      'salesOrders',
      (page) => ({
        params: JSON.stringify({
          sorting: [{ field: 'status', direction: 'asc' }],
          page,
          pageSize: PAGE_SIZE,
        }),
      }),
    ],
    ['/api/purchase-orders', 'purchaseOrders', paged(byStatus)],
    [
      '/api/vendors',
      'vendors',
      paged({ sortField: 'name', sortDirection: 'asc' }),
    ],
  ];

  it.each(statusOrNameLists)(
    'WHEN all pages of %s with equal sort values are read THEN every row shows exactly once',
    async (path, key, query) => {
      expectEveryRowOnce(await walkAllPages(path, query), own[key]);
    },
  );

  it('WHEN another tenant has equal values THEN none of its orders show', async () => {
    const ids = await walkAllPages(
      '/api/workshop/orders',
      paged({ sortField: 'status', sortDirection: 'asc' }),
    );
    expect(ids.filter((id) => foreign.orders.includes(id))).toEqual([]);
  });

  it('WHEN the same page is read twice THEN it lists the same orders in the same order', async () => {
    const query = paged({ sortField: 'customer', sortDirection: 'asc' });
    const read = async () => {
      const res = await request(app.getHttpServer())
        .get('/api/workshop/orders')
        .query(query(2))
        .set('Authorization', bearer)
        .expect(200);
      return (res.body.data as Row[]).map((row) => row.id);
    };
    const first = await read();
    expect(first).toHaveLength(PAGE_SIZE);
    expect(await read()).toEqual(first);
  });

  it('WHEN all vehicle pages are read descending THEN every vehicle shows exactly once', async () => {
    const ids = await walkAllPages(
      '/api/vehicles',
      paged({ sortField: 'make', sortDirection: 'desc' }),
    );
    expectEveryRowOnce(ids, own.vehicles);
  });
});
