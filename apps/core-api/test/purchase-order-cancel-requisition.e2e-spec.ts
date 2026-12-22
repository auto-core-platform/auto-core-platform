import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  purgeTestInventoryTransactions,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

const MIGRATION_STATEMENTS = readFileSync(
  resolve(
    process.cwd(),
    'prisma/migrations/20261222090000_aut3283_release_cancelled_order_reservations/migration.sql',
  ),
  'utf8',
)
  .replace(/--.*$/gm, '')
  .split(';')
  .map((part) => part.trim())
  .filter((part) => part !== '');

describe('Cancel of a job purchase order (e2e, AUT-3283)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let siteId: string;
  let vendorId: string;
  let brandId: number;
  let vehicleId: string;
  let authorization = '';
  let sequence = 0;
  const api = () => request(app.getHttpServer());

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    const tenant = await createTestTenant(basePrisma, 'aut3283');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    authorization = `Bearer ${createTestAuthToken(app.get(AuthService), tenant)}`;
    await purgeTestInventoryTransactions(basePrisma, tenantId);
    siteId = (await prisma.site.findFirstOrThrow({ where: { code: 'MAIN' } }))
      .id;
    const warehouse = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        code: 'WH-3283',
        name: 'Warehouse',
        type: 'warehouse',
      },
    });
    await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        code: 'BIN-3283',
        name: 'Bin',
        type: 'bin',
        parent_id: warehouse.id,
      },
    });
    brandId = (
      await prisma.brand.create({
        data: {
          tenant_id: tenantId,
          name: 'aut3283-make',
          normalized_name: 'aut3283-make',
          isVehicleMake: true,
        },
      })
    ).id;
    vendorId = (
      await prisma.vendor.create({
        data: {
          tenant_id: tenantId,
          name: 'Pad vendor',
          email: 'pads@vendor.test',
          account_number: 'AUT3283',
        },
      })
    ).id;
    vehicleId = (
      await prisma.vehicle.create({
        data: {
          tenant_id: tenantId,
          make: 'VW',
          model: 'Golf',
          year: 2020,
          make_brand_id: brandId,
        },
      })
    ).id;
  });

  afterAll(async () => {
    if (tenantId) await cleanupTestTenantGraph(basePrisma, tenantId);
    await teardownTestApp(app, basePrisma);
  });

  /** A job with one part line of 4, ordered through its requisition and sent. */
  const orderFourPads = async (withTote: boolean) => {
    sequence += 1;
    const catalogItem = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: `PAD-${sequence}`,
        name: 'Brake pad',
        cost_price: 10,
        retail_price: 20,
      },
    });
    const tote = withTote
      ? await prisma.storageLocation.create({
          data: {
            tenant_id: tenantId,
            site_id: siteId,
            code: `TOTE-${sequence}`,
            name: 'Tote',
            type: 'staging_tote',
          },
        })
      : null;
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        order_number: `WO-3283-${sequence}`,
        site_id: siteId,
        vehicle_id: vehicleId,
        status: 'IN_PROGRESS',
        odometer: 1000,
        fuel_level: 50,
        staging_location_id: tote?.id ?? null,
      },
    });
    const task = await prisma.workshopTask.create({
      data: {
        tenant_id: tenantId,
        workshop_order_id: order.id,
        title: 'Brakes',
      },
    });
    const line = await prisma.workshopTaskLineItem.create({
      data: {
        tenant_id: tenantId,
        workshop_task_id: task.id,
        type: 'PART',
        part_execution_status: 'PENDING_PICK',
        item_no: catalogItem.sku,
        description: 'Brake pad',
        quantity: 4,
        unit_price: 20,
        catalog_item_id: catalogItem.id,
      },
    });
    const po = await api()
      .post('/api/parts-requisitions/order')
      .set('Authorization', authorization)
      .send({
        vehicleMakeBrandId: brandId,
        vendorId,
        items: [{ workshopTaskLineItemId: line.id, quantity: 4, unitCost: 10 }],
      })
      .expect(201);
    await api()
      .post(`/api/purchase-orders/${po.body.id}/mark-as-sent`)
      .set('Authorization', authorization)
      .expect(200);
    return {
      orderId: order.id,
      lineId: line.id,
      poId: po.body.id as string,
      poItemId: po.body.items[0].id as string,
    };
  };
  type Job = Awaited<ReturnType<typeof orderFourPads>>;

  const receive = (job: Job, quantity: number) =>
    api()
      .post(`/api/purchase-orders/${job.poId}/receive`)
      .set('Authorization', authorization)
      .send({ items: [{ itemId: job.poItemId, quantity }] })
      .expect(201);
  const cancelRest = (job: Job) =>
    api()
      .post(`/api/purchase-orders/${job.poId}/cancel`)
      .set('Authorization', authorization)
      .send({ reason: 'Lieferant liefert nicht' })
      .expect(200);
  /** Issues 1 received part from the tote to the job. */
  const issueOne = async (job: Job) => {
    const [slice] = await slices(job);
    await api()
      .post(`/api/parts-reservations/${slice.id}/consume`)
      .set('Authorization', authorization)
      .send({ quantity: 1 })
      .expect(201);
  };
  const shortageOf = async (job: Job) => {
    const response = await api()
      .get('/api/parts-requisitions/shortages')
      .set('Authorization', authorization)
      .expect(200);
    return (
      response.body.data as Array<{
        workshopTaskLineItemId: string;
        shortageQuantity: string;
      }>
    ).find((row) => row.workshopTaskLineItemId === job.lineId)
      ?.shortageQuantity;
  };
  const availabilityOf = async (job: Job) => {
    const response = await api()
      .get(`/api/workshop/orders/${job.orderId}/pick-availability`)
      .set('Authorization', authorization)
      .expect(200);
    return response.body.lines[0];
  };
  const slices = (job: Job) =>
    prisma.partsReservation.findMany({
      where: {
        tenant_id: tenantId,
        workshop_task_line_item_id: job.lineId,
        status: { not: 'CANCELLED' },
      },
    });

  it('WHEN nothing was delivered THEN all 4 return to the parts demand', async () => {
    const job = await orderFourPads(true);
    await cancelRest(job);

    expect(await slices(job)).toHaveLength(0);
    expect(await shortageOf(job)).toBe('4');
    expect(await availabilityOf(job)).toMatchObject({
      ordered: '0',
      purchaseOrder: null,
    });
  });

  it('WHEN 1 of 4 is in the tote and the rest is cancelled THEN 1 stays with the job, 3 are in the parts demand and nothing is "ordered"', async () => {
    const job = await orderFourPads(true);
    await receive(job, 1);
    await cancelRest(job);

    const [slice, ...others] = await slices(job);
    expect(others).toHaveLength(0);
    expect(slice.status).toBe('STAGED');
    expect(Number(slice.quantity)).toBe(1);
    expect(Number(slice.quantity_staged)).toBe(1);
    expect(await shortageOf(job)).toBe('3');
    expect(await availabilityOf(job)).toMatchObject({
      remaining: '3',
      ordered: '0',
      purchaseOrder: null,
    });
    const requisition = await prisma.partsRequisition.findFirstOrThrow({
      where: {
        tenant_id: tenantId,
        lines: { some: { reservation: { id: slice.id } } },
      },
    });
    expect(requisition.status).toBe('ORDERED');
  });

  it('WHEN 1 of 4 was issued to the job and the rest is cancelled THEN 1 stays used up, 3 are in the parts demand and the pick list shows 3 open', async () => {
    const job = await orderFourPads(true);
    await receive(job, 1);
    await issueOne(job);
    await cancelRest(job);

    const [slice, ...others] = await slices(job);
    expect(others).toHaveLength(0);
    expect(slice.status).toBe('FULFILLED');
    expect(Number(slice.quantity)).toBe(1);
    expect(await shortageOf(job)).toBe('3');
    expect(await availabilityOf(job)).toMatchObject({
      remaining: '3',
      ordered: '0',
      purchaseOrder: null,
    });
  });

  it('WHEN 1 of 4 arrived without a free tote and the rest is cancelled THEN 1 stays reserved in the bin and 3 are in the parts demand', async () => {
    await prisma.storageLocation.updateMany({
      where: { tenant_id: tenantId, type: 'staging_tote' },
      data: { is_active: false },
    });
    const job = await orderFourPads(false);
    await receive(job, 1);
    await cancelRest(job);

    const [slice, ...others] = await slices(job);
    expect(others).toHaveLength(0);
    expect(slice.kind).toBe('ON_HAND');
    expect(Number(slice.quantity)).toBe(1);
    expect(await shortageOf(job)).toBe('3');
    expect(await availabilityOf(job)).toMatchObject({
      reserved: '1',
      ordered: '0',
      purchaseOrder: null,
    });
  });

  it('WHEN the migration runs over a slice stuck on a cancelled order THEN it keeps the delivery and frees the rest', async () => {
    const partly = await orderFourPads(true);
    const untouched = await orderFourPads(true);
    const open = await orderFourPads(true);
    const issued = await orderFourPads(true);
    await receive(partly, 1);
    await receive(issued, 1);
    await issueOne(issued);
    // The state the old cancel left behind: order CANCELLED, reservations unchanged.
    await prisma.purchaseOrder.updateMany({
      where: {
        tenant_id: tenantId,
        id: { in: [partly.poId, untouched.poId, issued.poId] },
      },
      data: { status: 'CANCELLED' },
    });

    await basePrisma.$transaction(async (tx) => {
      for (const statement of MIGRATION_STATEMENTS) {
        await tx.$executeRawUnsafe(statement);
      }
    });

    const [kept] = await slices(partly);
    expect(kept.status).toBe('STAGED');
    expect(Number(kept.quantity)).toBe(1);
    expect(await shortageOf(partly)).toBe('3');
    const [used] = await slices(issued);
    expect(used.status).toBe('FULFILLED');
    expect(Number(used.quantity)).toBe(1);
    expect(await shortageOf(issued)).toBe('3');
    expect((await availabilityOf(issued)).remaining).toBe('3');
    expect(await slices(untouched)).toHaveLength(0);
    expect(await shortageOf(untouched)).toBe('4');
    expect((await availabilityOf(untouched)).purchaseOrder).toBeNull();
    expect((await slices(open))[0].status).toBe('ORDERED');
    expect(await shortageOf(open)).toBeUndefined();
  });
});
