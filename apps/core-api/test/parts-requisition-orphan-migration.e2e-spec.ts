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
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

const MIGRATION_SQL = readFileSync(
  resolve(
    process.cwd(),
    'prisma/migrations/20261219110000_aut2758_release_orphan_requisitions/migration.sql',
  ),
  'utf8',
);
const MIGRATION_STATEMENTS = MIGRATION_SQL.replace(/--.*$/gm, '')
  .split(';')
  .map((part) => part.trim())
  .filter((part) => part !== '');

// The migration updates every tenant: relies on serial execution (jest-e2e maxWorkers: 1).
describe('AUT-2758 orphan requisition release migration (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenant: TestTenantResult | undefined;
  let prisma: PrismaService;
  let seeded: {
    orphan: { requisitionId: string; reservationIds: string[] };
    ordered: { requisitionId: string; reservationIds: string[] };
    received: { requisitionId: string; reservationIds: string[] };
    mixed: { requisitionId: string; reservationIds: string[] };
    onHandId: string;
    lineIds: Record<'orphan' | 'ordered' | 'received' | 'onHand', string>;
    shortageLineIds: string[];
    shortageStatus: number;
  };

  afterAll(async () => {
    if (tenant) {
      await cleanupTestTenantGraph(basePrisma, tenant.tenantId).catch(
        () => undefined,
      );
    }
    await teardownTestApp(app);
  });

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'aut2758-orphan');
    const tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    const site = await prisma.site.findFirstOrThrow({
      where: { code: 'MAIN' },
    });
    const stamp = Date.now();
    const location = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: site.id,
        code: `ORPH-${stamp}`,
        name: 'Orphan bin',
        type: 'bin',
      },
    });
    const catalogItem = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: `ORPH-SKU-${stamp}`,
        name: 'Brake pad',
        cost_price: 10,
        retail_price: 20,
      },
    });
    const brand = await prisma.brand.create({
      data: {
        tenant_id: tenantId,
        name: `orph-make-${stamp}`,
        normalized_name: `orph-make-${stamp}`,
        isVehicleMake: true,
      },
    });
    const vendor = await prisma.vendor.create({
      data: {
        tenant_id: tenantId,
        name: 'Orphan vendor',
        email: `orph-${stamp}@example.com`,
        account_number: `ORPH-ACC-${stamp}`,
      },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'Toyota',
        model: 'Corolla',
        year: 2020,
        make_brand_id: brand.id,
      },
    });
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        order_number: `ORPH-ORDER-${stamp}`,
        site_id: site.id,
        vehicle_id: vehicle.id,
        status: 'IN_PROGRESS',
        odometer: 50000,
        fuel_level: 75,
      },
    });
    const task = await prisma.workshopTask.create({
      data: {
        tenant_id: tenantId,
        workshop_order_id: order.id,
        title: 'Replace brake pads',
      },
    });
    const purchaseOrder = await prisma.purchaseOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: site.id,
        vendor_id: vendor.id,
        order_number: `ORPH-PO-${stamp}`,
        status: 'DRAFT',
      },
    });

    const newLine = (suffix: string) =>
      prisma.workshopTaskLineItem.create({
        data: {
          tenant_id: tenantId,
          workshop_task_id: task.id,
          type: 'PART',
          part_execution_status: 'PENDING_PICK',
          item_no: `${catalogItem.sku}-${suffix}`,
          description: `Line ${suffix}`,
          quantity: 1,
          unit_price: 20,
          catalog_item_id: catalogItem.id,
        },
      });
    const newPoItem = (lineNo: number) =>
      prisma.purchaseOrderItem.create({
        data: {
          tenant_id: tenantId,
          purchase_order_id: purchaseOrder.id,
          line_no: lineNo,
          catalog_item_id: catalogItem.id,
          quantity: 1,
          unit_cost: 10,
          quantity_received: 0,
        },
      });
    const newRequisition = async (
      slices: {
        lineId: string;
        status: 'OPEN' | 'ORDERED' | 'CANCELLED';
        poItemId?: string;
        quantityReceived?: number;
      }[],
    ) => {
      const requisition = await prisma.partsRequisition.create({
        data: {
          tenant_id: tenantId,
          vehicle_make_brand_id: brand.id,
          status: 'DRAFT',
        },
      });
      const reservationIds: string[] = [];
      for (const slice of slices) {
        const requisitionLine = await prisma.partsRequisitionLine.create({
          data: { tenant_id: tenantId, requisition_id: requisition.id },
        });
        const reservation = await prisma.partsReservation.create({
          data: {
            tenant_id: tenantId,
            workshop_task_line_item_id: slice.lineId,
            quantity: 1,
            quantity_received: slice.quantityReceived ?? 0,
            kind: 'REQUISITION',
            status: slice.status,
            requisition_line_id: requisitionLine.id,
            purchase_order_item_id: slice.poItemId ?? null,
          },
        });
        reservationIds.push(reservation.id);
      }
      return { requisitionId: requisition.id, reservationIds };
    };

    const orphanLine = await newLine('orphan');
    const orderedLine = await newLine('ordered');
    const receivedLine = await newLine('received');
    const onHandLine = await newLine('onhand');
    const mixedCancelledLine = await newLine('mixed-cancelled');
    const mixedActiveLine = await newLine('mixed-active');

    const orphan = await newRequisition([
      { lineId: orphanLine.id, status: 'OPEN' },
    ]);
    const ordered = await newRequisition([
      {
        lineId: orderedLine.id,
        status: 'ORDERED',
        poItemId: (await newPoItem(0)).id,
      },
    ]);
    const received = await newRequisition([
      { lineId: receivedLine.id, status: 'OPEN', quantityReceived: 1 },
    ]);
    const mixed = await newRequisition([
      { lineId: mixedCancelledLine.id, status: 'CANCELLED' },
      {
        lineId: mixedActiveLine.id,
        status: 'ORDERED',
        poItemId: (await newPoItem(1)).id,
      },
    ]);
    const onHand = await prisma.partsReservation.create({
      data: {
        tenant_id: tenantId,
        workshop_task_line_item_id: onHandLine.id,
        quantity: 1,
        kind: 'ON_HAND',
        status: 'OPEN',
        location_id: location.id,
      },
    });

    for (const statement of MIGRATION_STATEMENTS) {
      await basePrisma.$executeRawUnsafe(statement);
    }

    const authService = app.get(AuthService);
    const shortages = await request(app.getHttpServer())
      .get('/api/parts-requisitions/shortages')
      .set(
        'Authorization',
        `Bearer ${createTestAuthToken(authService, tenant)}`,
      );
    const shortageLineIds = shortages.body.data.map(
      (row: { workshopTaskLineItemId: string }) => row.workshopTaskLineItemId,
    );
    seeded = {
      orphan,
      ordered,
      received,
      mixed,
      onHandId: onHand.id,
      lineIds: {
        orphan: orphanLine.id,
        ordered: orderedLine.id,
        received: receivedLine.id,
        onHand: onHandLine.id,
      },
      shortageLineIds,
      shortageStatus: shortages.status,
    };
  });

  const reservationStatus = async (id: string) =>
    (await prisma.partsReservation.findFirstOrThrow({ where: { id } })).status;
  const requisitionStatus = async (id: string) =>
    (await prisma.partsRequisition.findFirstOrThrow({ where: { id } })).status;

  it('cancels the orphan slice and its emptied requisition', async () => {
    expect(await reservationStatus(seeded.orphan.reservationIds[0])).toBe(
      'CANCELLED',
    );
    expect(await requisitionStatus(seeded.orphan.requisitionId)).toBe(
      'CANCELLED',
    );
  });

  it('leaves an ORDERED slice with a purchase order item alone', async () => {
    expect(await reservationStatus(seeded.ordered.reservationIds[0])).toBe(
      'ORDERED',
    );
    expect(await requisitionStatus(seeded.ordered.requisitionId)).toBe('DRAFT');
  });

  it('leaves a slice that already received stock alone', async () => {
    expect(await reservationStatus(seeded.received.reservationIds[0])).toBe(
      'OPEN',
    );
    expect(await requisitionStatus(seeded.received.requisitionId)).toBe(
      'DRAFT',
    );
  });

  it('keeps a requisition that still has an active slice', async () => {
    expect(await reservationStatus(seeded.mixed.reservationIds[0])).toBe(
      'CANCELLED',
    );
    expect(await reservationStatus(seeded.mixed.reservationIds[1])).toBe(
      'ORDERED',
    );
    expect(await requisitionStatus(seeded.mixed.requisitionId)).toBe('DRAFT');
  });

  it('leaves ON_HAND reservations alone', async () => {
    expect(await reservationStatus(seeded.onHandId)).toBe('OPEN');
  });

  it('lists the released line in the shortages again and no covered line', async () => {
    expect(seeded.shortageStatus).toBe(200);
    expect(seeded.shortageLineIds).toContain(seeded.lineIds.orphan);
    expect(seeded.shortageLineIds).not.toContain(seeded.lineIds.ordered);
    expect(seeded.shortageLineIds).not.toContain(seeded.lineIds.received);
    expect(seeded.shortageLineIds).not.toContain(seeded.lineIds.onHand);
  });
});
