import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { reportWrongPrepCosts } from '../scripts/stock-prep-wrong-cost.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createVehicleStockSuite,
  disposeVehicleStockSuite,
  type VehicleStockSuite,
} from './helpers/vehicle-stock-suite.js';
import { startStockPrepOrder } from './helpers/stock-prep-order.js';

/** AUT-4681: an undone part issue takes its cost off the stock car again. Every booking is the real one. */
describe('Stock preparation part issue undo (AUT-4681 e2e)', () => {
  let suite: VehicleStockSuite;
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantId: string;
  let siteId: string;

  const api = (method: 'get' | 'post' | 'patch', url: string) =>
    request(app.getHttpServer())
      [method](url)
      .set('Authorization', `Bearer ${suite.authToken}`);

  beforeAll(async () => {
    suite = await createVehicleStockSuite();
    ({ app, prisma, tenantId } = suite);
    await api('get', '/api/labor/categories').expect(200);
    siteId = (
      await prisma.site.findFirstOrThrow({ where: { tenant_id: tenantId } })
    ).id;
  });

  afterAll(async () => {
    await disposeVehicleStockSuite(suite);
  });

  /** A preparation order with one part line of `qty` pieces, each costing 100. */
  async function startPrep(tag: string, qty: number) {
    const { vehicleId, orderId, taskId } = await startStockPrepOrder(
      suite,
      tag,
    );
    const tote = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        code: `TOTE-${tag}`,
        name: 'Job tote',
        type: 'staging_tote',
      },
    });
    const article = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: `AUT4681-${tag}`,
        name: 'Brake pads',
        cost_price: 100,
        retail_price: 150,
      },
    });
    const line = await prisma.workshopTaskLineItem.create({
      data: {
        tenant_id: tenantId,
        workshop_task_id: taskId,
        type: 'PART',
        part_execution_status: 'PENDING_PICK',
        item_no: article.sku,
        description: article.name,
        quantity: qty,
        unit_price: 150,
        catalog_item_id: article.id,
      },
    });
    const linePath = `/api/workshop/orders/${orderId}/tasks/${taskId}/line-items/${line.id}`;

    /** Puts pieces into the job tote, as picking does. */
    const stage = async (pieces: number) => {
      // Each issue releases the empty tote; picking takes it again.
      await prisma.workshopOrder.update({
        where: { id: orderId },
        data: { staging_location_id: tote.id },
      });
      await prisma.inventoryStock.upsert({
        where: {
          tenant_id_catalog_item_id_site_id_location_id: {
            tenant_id: tenantId,
            catalog_item_id: article.id,
            site_id: siteId,
            location_id: tote.id,
          },
        },
        create: {
          tenant_id: tenantId,
          catalog_item_id: article.id,
          site_id: siteId,
          location_id: tote.id,
          quantity_on_hand: pieces,
        },
        update: { quantity_on_hand: { increment: pieces } },
      });
      await prisma.partsReservation.create({
        data: {
          tenant_id: tenantId,
          workshop_task_line_item_id: line.id,
          quantity: pieces,
          quantity_staged: pieces,
          kind: 'ON_HAND',
          status: 'STAGED',
          location_id: tote.id,
          tote_cost_basis: 100,
        },
      });
      await prisma.workshopTaskLineItem.update({
        where: { id: line.id },
        data: { part_execution_status: 'STAGED' },
      });
    };

    const finish = () =>
      api('patch', `/api/workshop/orders/${orderId}/tasks/${taskId}`)
        .send({ status: 'DONE' })
        .expect(200);
    const undo = () => api('post', `${linePath}/undo-issue`).expect(200);
    /** The undone piece is not needed after all: back on the shelf, off the line. */
    const undoGiveBackAndFinish = async () => {
      await undo();
      const bin = await prisma.storageLocation.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          code: `BIN-${tag}`,
          name: 'Shelf',
          type: 'bin',
        },
      });
      await api('post', `${linePath}/return-staged`)
        .send({ returnLocationId: bin.id, stillNeeded: false })
        .expect(200);
      await finish();
    };

    return {
      vehicleId,
      stage,
      issue: () => api('post', `${linePath}/issue`).expect(200),
      undo,
      finish,
      undoGiveBackAndFinish,
    };
  }

  async function bookedCost(vehicleId: string) {
    const entries = await prisma.vehicleLedgerEntry.findMany({
      where: {
        tenant_id: tenantId,
        vehicle_id: vehicleId,
        entry_type: 'WORKSHOP_COST',
      },
    });
    const vehicle = await prisma.vehicle.findFirstOrThrow({
      where: { id: vehicleId, tenant_id: tenantId },
    });
    return {
      entries: entries.map((entry) => Number(entry.amount)),
      // Purchase price 10000 plus the preparation.
      stockCost: Number(vehicle.stock_cost_basis),
    };
  }

  /** One piece issued, undone and issued again, then the order finished. */
  async function issueUndoneAndRepeated(tag: string) {
    const prep = await startPrep(tag, 1);
    await prep.stage(1);
    await prep.issue();
    await prep.undo();
    await prep.issue();
    await prep.finish();
    return prep;
  }

  const report = () => reportWrongPrepCosts(prisma, tenantId);

  it('WHEN a part is issued THEN the car is booked 100', async () => {
    const prep = await startPrep('ISS4681', 1);
    await prep.stage(1);
    await prep.issue();
    await prep.finish();

    expect(await bookedCost(prep.vehicleId)).toEqual({
      entries: [100],
      stockCost: 10100,
    });
  });

  it('WHEN the issue is undone THEN nothing is booked on the car', async () => {
    const prep = await startPrep('UND4681', 1);
    await prep.stage(1);
    await prep.issue();
    await prep.undoGiveBackAndFinish();

    expect(await bookedCost(prep.vehicleId)).toEqual({
      entries: [],
      stockCost: 10000,
    });
  });

  it('WHEN a part is issued, undone and issued again THEN the car is booked 100 and the check does not list it', async () => {
    const prep = await issueUndoneAndRepeated('AGN4681');

    expect(await bookedCost(prep.vehicleId)).toEqual({
      entries: [100],
      stockCost: 10100,
    });
    expect(await report()).toEqual([]);
  });

  it('WHEN 3 are issued and 1 is undone THEN the car is booked the cost of 2', async () => {
    const prep = await startPrep('PRT4681', 3);
    await prep.stage(2);
    await prep.issue();
    await prep.stage(1);
    await prep.issue();
    await prep.undoGiveBackAndFinish();

    expect(await bookedCost(prep.vehicleId)).toEqual({
      entries: [200],
      stockCost: 10200,
    });
  });

  it('WHEN a car carries the old sum THEN the read-only check lists it and changes nothing', async () => {
    const prep = await issueUndoneAndRepeated('OLD4681');
    // Before the fix all three rows were added up.
    const entry = await prisma.vehicleLedgerEntry.findFirstOrThrow({
      where: {
        tenant_id: tenantId,
        vehicle_id: prep.vehicleId,
        entry_type: 'WORKSHOP_COST',
      },
    });
    await prisma.vehicleLedgerEntry.update({
      where: { id: entry.id },
      data: { amount: 300 },
    });

    const listed = await report();

    expect(listed).toEqual([
      expect.objectContaining({
        vehicleId: prep.vehicleId,
        ledgerEntryId: entry.id,
        bookedAmount: '300.00',
        partsCost: '100.00',
        laborCost: '0.00',
        overstatedBy: '200.00',
      }),
    ]);
    expect(await bookedCost(prep.vehicleId)).toMatchObject({ entries: [300] });
  });
});
