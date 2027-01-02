import { createE2eApp } from './helpers/e2e-suite.js';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import {
  LocationType,
  PartsReservationKind,
  PartsReservationStatus,
  Prisma,
  TenantMemberRole,
  WorkshopLineItemType,
  WorkshopOrderStatus,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import { AuthService } from '../src/auth/auth.service.js';
import { LedgerService } from '../src/inventory/ledger.service.js';
import { StockMoveService } from '../src/inventory/stock-move.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { viennaIsoDay } from '../src/vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  runWithTenantContext,
} from './tenant-test-utils.js';
import { openAccountingExportFinancePeriod } from './accounting-export-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import type { InventoryCountProtocolDto } from '../src/inventory-count/dto/inventory-count-protocol.dto.js';

/** The Vienna day, as the API counts; the UTC day is yesterday for the first hour after midnight. */
function isoDaysFromNow(days: number): string {
  return viennaIsoDay(new Date(Date.now() + days * 86_400_000));
}

type CountBody = {
  id: string;
  countNumber: string;
  status: string;
  blindCount: boolean;
  finishedCounterIds: string[];
  openedAt: string | null;
  description: string | null;
  createdByName: string | null;
  openedByName: string | null;
  completedByName: string | null;
  postedByName: string | null;
  cancelledByName: string | null;
  lines: {
    id: string;
    sku: string;
    locationCode: string;
    unitCost: string | null;
    unitCostSource: string | null;
    expectedQtySnapshot: string | null;
    onHandAtCount: string | null;
    bookingDifference: string | null;
    movedBetweenCountAndEntry?: string | null;
    alreadyBookedByCountNumber?: string | null;
    countedQty: string | null;
    addedOnScanner: boolean;
    addedOnWeb: boolean;
    recountRequested: boolean;
    stagingOrderId?: string | null;
    stagingOrderNumber?: string | null;
    hasStagedParts?: boolean;
    entries: {
      quantity: string;
      assumedZero: boolean;
      countedAt?: string;
      createdAt?: string;
    }[];
  }[];
};

describe('Inventory count (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantId: string;
  let testTenant: Awaited<ReturnType<typeof createTestTenant>>;
  let adminToken: string;
  let siteId: string;
  let itemId: string;
  let binId: string;

  const http = () => request(app.getHttpServer());

  async function receive(quantity: number): Promise<void> {
    await http()
      .post(`/api/inventory/${itemId}/receive`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ locationId: binId, quantity })
      .expect(204);
  }

  async function createCount(
    overrides: Record<string, unknown> = {},
    authorization = `Bearer ${adminToken}`,
  ): Promise<CountBody> {
    const res = await http()
      .post('/api/inventory-counts')
      .set('Authorization', authorization)
      .send({ scope: 'SITE', effectiveDate: isoDaysFromNow(0), ...overrides })
      .expect(201);
    return res.body as CountBody;
  }

  async function act(
    id: string,
    action: string,
    expected: number,
    authorization = `Bearer ${adminToken}`,
  ): Promise<CountBody> {
    const res = await http()
      .post(`/api/inventory-counts/${id}/${action}`)
      .set('Authorization', authorization)
      .send(action === 'cancel' ? { reason: 'Test cancel' } : undefined)
      .expect(expected);
    return res.body as CountBody;
  }

  async function enter(
    countId: string,
    lineId: string,
    quantity: number,
    expected = 201,
  ): Promise<CountBody> {
    const res = await http()
      .post(`/api/inventory-counts/${countId}/lines/${lineId}/entries`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ quantity })
      .expect(expected);
    return res.body as CountBody;
  }

  async function recount(
    id: string,
    lineIds: string[],
    expected = 200,
    authorization = `Bearer ${adminToken}`,
  ): Promise<CountBody> {
    const res = await http()
      .post(`/api/inventory-counts/${id}/recount`)
      .set('Authorization', authorization)
      .send({ lineIds })
      .expect(expected);
    return res.body as CountBody;
  }

  /** Open a site count with 10 on hand, enter `counted`, complete it. */
  async function countedAndCompleted(counted: number): Promise<CountBody> {
    await receive(10);
    const created = await createCount();
    const opened = await act(created.id, 'open', 200);
    await enter(created.id, opened.lines[0].id, counted);
    return act(created.id, 'complete', 200);
  }

  /** Member bearer with the main site active, so role checks run past the site gate. */
  async function memberBearer(role: TenantMemberRole): Promise<string> {
    const bearer = await createMemberBearer(
      prisma,
      app.get(AuthService),
      testTenant,
      role,
    );
    await runWithTenantContext(tenantId, async () => {
      const { id } = await prisma.user.update({
        where: { firebaseUid: `e2e-${role.toLowerCase()}-${tenantId}` },
        data: {
          active_site_id: null,
          firstName: 'Member',
          lastName: role,
        },
        select: { id: true },
      });
      await prisma.siteMembership.create({
        data: { tenant_id: tenantId, user_id: id, site_id: siteId },
      });
      await prisma.user.update({
        where: { id },
        data: { active_site_id: siteId },
      });
    });
    return bearer;
  }

  async function stockRow() {
    return createTenantAwarePrisma(
      prisma,
      tenantId,
    ).inventoryStock.findFirstOrThrow({
      where: { catalog_item_id: itemId, location_id: binId },
    });
  }

  async function expectSingleMinusTwoPosting(onHand: string): Promise<void> {
    const rows = await countAdjustments();
    expect(rows).toHaveLength(1);
    expect(rows[0].quantity.toString()).toBe('-2');
    expect((await stockRow()).quantity_on_hand.toString()).toBe(onHand);
  }

  async function countAdjustments() {
    return createTenantAwarePrisma(
      prisma,
      tenantId,
    ).inventoryTransaction.findMany({
      where: { item_id: itemId, type: 'ADJUSTMENT' },
      orderBy: { seq: 'asc' },
    });
  }

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    testTenant = await createTestTenant(prisma, 'inventory-count');
    tenantId = testTenant.tenantId;
    adminToken = createTestAuthToken(app.get(AuthService), testTenant);
    siteId = await resolveTestMainSiteId(prisma, tenantId);
    // AUT-2558: histories show names only, so the acting users need one.
    await runWithTenantContext(tenantId, () =>
      prisma.user.update({
        where: { firebaseUid: `e2e-user-${tenantId}` },
        data: { firstName: 'Count', lastName: 'Admin' },
      }),
    );

    const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
    itemId = (
      await tenantPrisma.catalogItem.create({
        data: {
          tenant_id: tenantId,
          sku: 'COUNT-PART-001',
          name: 'Count filter',
          cost_price: 4.5,
          retail_price: 9.99,
          unit: 'pcs',
        },
      })
    ).id;
    const warehouse = await tenantPrisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        code: 'WH-COUNT',
        name: 'Count warehouse',
        type: LocationType.warehouse,
        site_id: siteId,
      },
    });
    binId = (
      await tenantPrisma.storageLocation.create({
        data: {
          tenant_id: tenantId,
          code: 'BIN-COUNT-1',
          name: 'Count bin',
          type: LocationType.bin,
          site_id: siteId,
          parent_id: warehouse.id,
        },
      })
    ).id;
  });

  afterEach(async () => {
    if (tenantId) {
      await cleanupTestTenantGraph(prisma, tenantId);
      tenantId = '';
    }
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  async function protocol(
    id: string,
    authorization = `Bearer ${adminToken}`,
    expected = 200,
  ) {
    const res = await http()
      .get(`/api/inventory-counts/${id}/protocol`)
      .set('Authorization', authorization)
      .expect(expected);
    return res.body as InventoryCountProtocolDto;
  }

  it('AUT-3164: the posted protocol names head, persons and values, and stays the same after later receipts', async () => {
    const completed = await countedAndCompleted(8);
    await act(completed.id, 'post', 200);

    const posted = await protocol(completed.id);

    expect(posted).toMatchObject({
      countNumber: completed.countNumber,
      status: 'POSTED',
      valuation: 'FIXED',
      completedByName: 'Count Admin',
      postedByName: 'Count Admin',
      counterNames: ['Count Admin'],
      totals: { stockValue: '36.00', balanceValue: '-9.00' },
    });
    expect(posted.companyName).toBeTruthy();
    expect(posted.siteName).toBeTruthy();
    expect(posted.lines[0]).toMatchObject({
      unit: 'pcs',
      unitValue: '4.5',
      stockValue: '36.00',
      countKind: 'COUNTED',
    });
    const stored = await createTenantAwarePrisma(
      prisma,
      tenantId,
    ).inventoryCountItemValue.findFirstOrThrow({
      where: { count_id: completed.id },
    });
    expect(stored.unit_value.toString()).toBe('4.5');

    await createTenantAwarePrisma(prisma, tenantId).catalogItem.update({
      where: { id: itemId },
      data: { cost_price: 9 },
    });
    await receive(5);

    expect((await protocol(completed.id)).totals).toEqual(posted.totals);
  });

  it('AUT-3164: an assumed 0 and a recount that was never entered are marked', async () => {
    const opened = await countWithOneUncountedLine();
    await http()
      .post(`/api/inventory-counts/${opened.id}/complete`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ uncountedAsZero: true })
      .expect(200);
    await recount(opened.id, [opened.lines[0].id]);
    await act(opened.id, 'complete', 200);

    const body = await protocol(opened.id);

    expect(body.valuation).toBe('PROVISIONAL');
    expect(body.lines.map((line) => [line.countKind, line.recount])).toEqual([
      ['COUNTED', 'MISSING'],
      ['ASSUMED_ZERO', 'NONE'],
    ]);
    expect(body.lines[1].countedByName).toBeNull();
    expect(body).toMatchObject({
      assumedZeroCount: 1,
      recountMissingCount: 1,
    });
  });

  it('AUT-3164: accounting reads the values, sales gets none, TECH gets nothing', async () => {
    const completed = await countedAndCompleted(8);
    await act(completed.id, 'post', 200);

    const accounting = await memberBearer(TenantMemberRole.ACCOUNTING);
    expect((await protocol(completed.id, accounting)).totals).toMatchObject({
      stockValue: '36.00',
    });

    const sales = await memberBearer(TenantMemberRole.SALES);
    const redacted = await protocol(completed.id, sales);
    expect(redacted.valuesVisible).toBe(false);
    expect(redacted.totals).toBeNull();
    expect(redacted.lines[0]).toMatchObject({
      countedQty: '8',
      unitValue: null,
      stockValue: null,
      differenceValue: null,
    });

    const tech = await memberBearer(TenantMemberRole.TECH);
    await protocol(completed.id, tech, 403);
  });

  it('AUT-3164: a count that is not completed has no protocol', async () => {
    await receive(10);
    const created = await createCount();

    await protocol(created.id, `Bearer ${adminToken}`, 409);
  });

  it('scenario 1: expected 10, entry 8, nothing moves, posting writes -2 with reason INVENTORY_COUNT', async () => {
    const completed = await countedAndCompleted(8);

    const posted = await act(completed.id, 'post', 200);

    expect(posted.status).toBe('POSTED');
    const rows = await countAdjustments();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      reason: 'INVENTORY_COUNT',
      reference_id: completed.countNumber,
    });
    expect(rows[0].quantity.toString()).toBe('-2');
    expect((await stockRow()).quantity_on_hand.toString()).toBe('8');

    await runWithTenantContext(
      tenantId,
      async () => {
        await expect(
          app.get(LedgerService).verifyLedgerIntegrity(itemId, binId),
        ).resolves.toBe(true);
      },
      { userId: testTenant.firebaseUid, activeSiteId: siteId },
    );
  });

  it('AUT-2113: the difference is booked with cost_basis and value_source, and the line shows exactly that value', async () => {
    const completed = await countedAndCompleted(8);
    const preview = await http()
      .get(`/api/inventory-counts/${completed.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((preview.body as CountBody).lines[0]).toMatchObject({
      unitCost: '4.5',
      unitCostSource: 'AVG',
    });

    await act(completed.id, 'post', 200);

    const rows = await countAdjustments();
    expect(rows).toHaveLength(1);
    expect(rows[0].cost_basis?.toString()).toBe('4.5');
    expect(rows[0].value_source).toBe('AVG');
    const posted = await http()
      .get(`/api/inventory-counts/${completed.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((posted.body as CountBody).lines[0]).toMatchObject({
      unitCost: '4.5',
      unitCostSource: 'AVG',
    });
  });

  it('AUT-2113: a plus difference is booked with cost_basis and value_source and enters the average valuation', async () => {
    await receive(10);
    const created = await createCount();
    const opened = await act(created.id, 'open', 200);
    await enter(created.id, opened.lines[0].id, 12);
    await act(created.id, 'complete', 200);
    const valuation = () =>
      createTenantAwarePrisma(
        prisma,
        tenantId,
      ).inventoryValuation.findFirstOrThrow({
        where: { catalog_item_id: itemId },
      });
    const before = await valuation();

    await act(created.id, 'post', 200);

    const rows = await countAdjustments();
    expect(rows).toHaveLength(1);
    expect(rows[0].quantity.toString()).toBe('2');
    expect(rows[0].cost_basis?.toString()).toBe('4.5');
    expect(rows[0].value_source).toBe('AVG');
    const after = await valuation();
    expect(Number(after.valued_quantity)).toBe(
      Number(before.valued_quantity) + 2,
    );
    expect(Number(after.average_unit_cost)).toBe(4.5);
  });

  it('AUT-2113: an article without average or last cost refuses posting with INVENTORY_COUNT_POSTING_NO_VALUATION and books nothing', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
    await tenantPrisma.catalogItem.update({
      where: { id: itemId },
      data: { cost_price: null },
    });
    await tenantPrisma.inventoryStock.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        catalog_item_id: itemId,
        location_id: binId,
        quantity_on_hand: 10,
      },
    });
    const created = await createCount();
    const opened = await act(created.id, 'open', 200);
    await enter(created.id, opened.lines[0].id, 8);
    await act(created.id, 'complete', 200);

    const res = await http()
      .post(`/api/inventory-counts/${created.id}/post`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(422);

    expect(res.body).toMatchObject({
      code: 'INVENTORY_COUNT_POSTING_NO_VALUATION',
      sku: 'COUNT-PART-001',
      locationCode: 'BIN-COUNT-1',
    });
    expect(await countAdjustments()).toHaveLength(0);
    expect((await stockRow()).quantity_on_hand.toString()).toBe('10');
  });

  it('scenario 2: 3 received after the entry and before posting, posting still writes -2', async () => {
    const completed = await countedAndCompleted(8);
    await receive(3);

    await act(completed.id, 'post', 200);

    await expectSingleMinusTwoPosting('11');
  });

  async function preview(
    id: string,
    expected: number,
    authorization = `Bearer ${adminToken}`,
  ) {
    return http()
      .get(`/api/inventory-counts/${id}/posting-preview`)
      .set('Authorization', authorization)
      .expect(expected);
  }

  it('AUT-2112: a receipt after opening is counted: difference 0 and nothing to post, before and after posting', async () => {
    await receive(10);
    const created = await createCount();
    const opened = await act(created.id, 'open', 200);
    await receive(2);
    await enter(created.id, opened.lines[0].id, 12);
    const completed = await act(created.id, 'complete', 200);

    expect(completed.lines[0]).toMatchObject({
      expectedQtySnapshot: '10',
      onHandAtCount: '12',
      bookingDifference: '0',
    });
    const before = await preview(created.id, 200);
    expect(before.body).toEqual({
      positionCount: 0,
      totalValue: '0',
      effectiveDate: isoDaysFromNow(0),
      countDateBookable: false,
      countDateLockedUntil: null,
      movementsSinceEffectiveDate: 0,
      surplusCount: 0,
      surplusValue: '0',
      shortageCount: 0,
      shortageValue: '0',
      alreadyBooked: [],
      blocked: [],
      blockedValue: '0',
      topDeviations: [],
    });

    const posted = await act(created.id, 'post', 200);

    expect(posted.lines[0]).toMatchObject({
      onHandAtCount: '12',
      bookingDifference: '0',
    });
    expect(await countAdjustments()).toHaveLength(0);
  });

  it('AUT-2112: preview and posted line show the booked difference and write nothing', async () => {
    await receive(10);
    const created = await createCount();
    const opened = await act(created.id, 'open', 200);
    await preview(created.id, 409);
    await receive(2);
    await enter(created.id, opened.lines[0].id, 8);
    const completed = await act(created.id, 'complete', 200);

    expect(completed.lines[0].bookingDifference).toBe('-4');
    const before = await preview(created.id, 200);
    expect(before.body).toEqual({
      positionCount: 1,
      totalValue: '-18',
      effectiveDate: isoDaysFromNow(0),
      countDateBookable: false,
      countDateLockedUntil: null,
      movementsSinceEffectiveDate: 0,
      surplusCount: 0,
      surplusValue: '0',
      shortageCount: 1,
      shortageValue: '-18',
      alreadyBooked: [],
      blocked: [],
      blockedValue: '0',
      topDeviations: [
        { lineId: opened.lines[0].id, difference: '-4', value: '-18' },
      ],
    });
    expect(await countAdjustments()).toHaveLength(0);
    expect((await stockRow()).quantity_on_hand.toString()).toBe('12');

    const posted = await act(created.id, 'post', 200);

    expect(posted.lines[0].bookingDifference).toBe('-4');
    const rows = await countAdjustments();
    expect(rows).toHaveLength(1);
    expect(rows[0].quantity.toString()).toBe('-4');
    expect((await stockRow()).quantity_on_hand.toString()).toBe('8');
  });

  it('AUT-2112: the preview is stock.adjust only', async () => {
    const completed = await countedAndCompleted(8);
    const sales = await memberBearer(TenantMemberRole.SALES);

    await preview(completed.id, 403, sales);
  });

  it('scenario 3: a recount keeps both entries and the line shows the latest', async () => {
    await receive(10);
    const created = await createCount();
    const opened = await act(created.id, 'open', 200);
    const lineId = opened.lines[0].id;

    await enter(created.id, lineId, 8);
    const recounted = await enter(created.id, lineId, 9);

    const line = recounted.lines[0];
    expect(line.entries.map((entry) => entry.quantity)).toEqual(['8', '9']);
    expect(line.countedQty).toBe('9');
    expect(recounted.status).toBe('COUNTING');
  });

  it('scenario 4: posting that would take on-hand below reserved is refused and names the line', async () => {
    const completed = await countedAndCompleted(8);
    await createTenantAwarePrisma(prisma, tenantId).inventoryStock.updateMany({
      where: { catalog_item_id: itemId, location_id: binId },
      data: { quantity_reserved: 9 },
    });

    const res = await http()
      .post(`/api/inventory-counts/${completed.id}/post`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(422);

    expect(res.body.code).toBe('INVENTORY_COUNT_POSTING_BELOW_RESERVED');
    expect(res.body.message).toContain('COUNT-PART-001');
    expect(res.body.message).toContain('BIN-COUNT-1');
    expect(res.body.blockedLines).toBe('COUNT-PART-001 @ BIN-COUNT-1');
    expect(await countAdjustments()).toHaveLength(0);
    const detail = await http()
      .get(`/api/inventory-counts/${completed.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((detail.body as CountBody).status).toBe('COMPLETED');
  });

  /** One bookable bin line (10 on hand, counted 8) and one tote line blocked by 2 staged parts. */
  async function completedCountWithBlockedToteLine() {
    const seeded = await seedStagedOrderInTote(
      'WO-2026-0072',
      'VIE-TOTE-03',
      2,
    );
    await receive(10);
    const created = await createCount();
    const opened = await act(created.id, 'open', 200);
    const toteLine = opened.lines.find(
      (line) => line.locationCode === 'VIE-TOTE-03',
    )!;
    const binLine = opened.lines.find((line) => line.id !== toteLine.id)!;
    await enter(created.id, toteLine.id, 0);
    await enter(created.id, binLine.id, 8);
    await act(created.id, 'complete', 200);
    return { ...seeded, countId: created.id, toteLine, binLine };
  }

  it('AUT-3152: the preview names the blocked line with the order holding it and leaves it out of the sums', async () => {
    const { countId, toteLine, order } =
      await completedCountWithBlockedToteLine();

    const res = await preview(countId, 200);

    expect(res.body.positionCount).toBe(1);
    expect(res.body.blockedValue).not.toBe('0');
    expect(res.body.blocked).toEqual([
      {
        lineId: toteLine.id,
        sku: 'COUNT-PART-001',
        locationCode: 'VIE-TOTE-03',
        reservedQuantity: '2',
        quantityAfterPosting: '0',
        orders: [
          {
            kind: 'WORKSHOP',
            orderId: order.id,
            orderNumber: 'WO-2026-0072',
            quantity: '2',
          },
        ],
      },
    ]);
  });

  it('AUT-3152: posting with the blocked line books the rest and moves the blocked line into a new count', async () => {
    const { countId, toteLine, binLine } =
      await completedCountWithBlockedToteLine();

    const res = await http()
      .post(`/api/inventory-counts/${countId}/post`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ recountLineIds: [toteLine.id] })
      .expect(200);

    const posted = res.body as CountBody & {
      recountCount: { id: string; countNumber: string };
    };
    expect(posted.status).toBe('POSTED');
    const rows = await countAdjustments();
    expect(rows.map((row) => row.quantity.toString())).toEqual(['-2']);
    const lines = new Map(posted.lines.map((line) => [line.id, line]));
    expect(lines.get(binLine.id)?.bookingDifference).toBe('-2');
    expect(lines.get(toteLine.id)?.bookingDifference).toBeNull();

    const followUp = await http()
      .get(`/api/inventory-counts/${posted.recountCount.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(followUp.body).toMatchObject({
      countNumber: posted.recountCount.countNumber,
      status: 'COUNTING',
      lines: [
        {
          locationCode: 'VIE-TOTE-03',
          countedQty: null,
          recountRequested: true,
        },
      ],
    });
  });

  it('AUT-3152: a reservation on the bin lists its workshop order, and posting without the line stays refused', async () => {
    const { order, lineItem } = await seedStagedOrderInTote(
      'WO-2026-0073',
      'VIE-TOTE-04',
      1,
    );
    await receive(10);
    const created = await createCount();
    const opened = await act(created.id, 'open', 200);
    const binLine = opened.lines.find(
      (line) => line.locationCode === 'BIN-COUNT-1',
    )!;
    const toteLine = opened.lines.find((line) => line.id !== binLine.id)!;
    await enter(created.id, binLine.id, 2);
    await enter(created.id, toteLine.id, 1);
    const completed = await act(created.id, 'complete', 200);
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
    await tenantPrisma.partsReservation.create({
      data: {
        tenant_id: tenantId,
        workshop_task_line_item_id: lineItem.id,
        quantity: 4,
        kind: PartsReservationKind.ON_HAND,
        status: PartsReservationStatus.OPEN,
        location_id: binId,
      },
    });
    await tenantPrisma.inventoryStock.updateMany({
      where: { catalog_item_id: itemId, location_id: binId },
      data: { quantity_reserved: 4 },
    });

    const res = await preview(completed.id, 200);

    expect(res.body.blocked).toEqual([
      expect.objectContaining({
        lineId: binLine.id,
        reservedQuantity: '4',
        quantityAfterPosting: '2',
        orders: [
          {
            kind: 'WORKSHOP',
            orderId: order.id,
            orderNumber: 'WO-2026-0073',
            quantity: '4',
          },
        ],
      }),
    ]);
    await http()
      .post(`/api/inventory-counts/${completed.id}/post`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ recountLineIds: [randomUUID()] })
      .expect(422);
    expect(await countAdjustments()).toHaveLength(0);
  });

  async function setFourEyes(enabled: boolean): Promise<void> {
    await runWithTenantContext(tenantId, async () => {
      await prisma.financeSettings.upsert({
        where: { tenant_id: tenantId },
        update: { inventory_count_four_eyes: enabled },
        create: {
          tenant_id: tenantId,
          workshop_order_prefix: 'WO-2026-',
          inventory_count_four_eyes: enabled,
        },
      });
    });
  }

  it('AUT-2122: the detail names who created, opened, completed and posted the count', async () => {
    const completed = await countedAndCompleted(8);
    const posted = await act(completed.id, 'post', 200);

    expect(posted.createdByName).toBe('Count Admin');
    expect(JSON.stringify(posted)).not.toContain('@');
    expect(posted.openedByName).toBe(posted.createdByName);
    expect(posted.completedByName).toBe(posted.createdByName);
    expect(posted.postedByName).toBe(posted.createdByName);
    expect(posted.cancelledByName).toBeNull();
  });

  it('AUT-2122: the detail names who cancelled the count', async () => {
    const created = await createCount();

    const cancelled = await act(created.id, 'cancel', 200);

    expect(cancelled.cancelledByName).toBe(cancelled.createdByName);
    expect(cancelled.postedByName).toBeNull();
  });

  it('AUT-2122: four-eyes on refuses the completer with INVENTORY_COUNT_FOUR_EYES_REQUIRED, a second person posts', async () => {
    await setFourEyes(true);
    const completed = await countedAndCompleted(8);

    const refused = await http()
      .post(`/api/inventory-counts/${completed.id}/post`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(409);
    expect(refused.body).toMatchObject({
      code: 'INVENTORY_COUNT_FOUR_EYES_REQUIRED',
    });
    expect(await countAdjustments()).toHaveLength(0);

    const owner = await memberBearer(TenantMemberRole.OWNER);
    const posted = await act(completed.id, 'post', 200, owner);
    expect(posted.status).toBe('POSTED');
    expect(posted.postedByName).not.toBe(posted.completedByName);
  });

  it('AUT-2122: four-eyes off lets the completer post', async () => {
    await setFourEyes(false);
    const completed = await countedAndCompleted(8);

    const posted = await act(completed.id, 'post', 200);

    expect(posted.status).toBe('POSTED');
  });

  it('AUT-2561: an unnamed count gets "Inventur <Datum> – <Standort>"; list and detail never show an empty name', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
    const site = await tenantPrisma.site.findFirstOrThrow({
      where: { id: siteId },
    });
    const day = isoDaysFromNow(0);
    const [y, m, d] = day.split('-');
    const created = await createCount({ effectiveDate: day });
    expect(created.description).toBe(`Inventur ${d}.${m}.${y} – ${site.name}`);
    const detail = await http()
      .get(`/api/inventory-counts/${created.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((detail.body as CountBody).description).toBe(created.description);
    const blank = await createCount({ effectiveDate: day, description: '   ' });
    expect(blank.description).toBe(created.description);
    const list = await http()
      .get('/api/inventory-counts')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const rows = (list.body.data ?? list.body) as CountBody[];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => !!row.description?.trim())).toBe(true);
  });

  it('AUT-2561: a location-bound unnamed count is named after its root location', async () => {
    const day = isoDaysFromNow(0);
    const [y, m, d] = day.split('-');
    const bin = await createTenantAwarePrisma(
      prisma,
      tenantId,
    ).storageLocation.findFirstOrThrow({
      where: { id: binId },
    });
    const created = await createCount({
      scope: 'LOCATION_SUBTREE',
      rootLocationId: binId,
      effectiveDate: day,
    });
    expect(created.description).toBe(`Inventur ${d}.${m}.${y} – ${bin.name}`);
  });

  it('AUT-2561: a typed name stays unchanged', async () => {
    const created = await createCount({ description: 'Jahresinventur' });
    expect(created.description).toBe('Jahresinventur');
  });

  it('AUT-2121: SALES cannot cancel a COMPLETED count, can cancel before review; stock.adjust can cancel it', async () => {
    const completed = await countedAndCompleted(8);
    const sales = await memberBearer(TenantMemberRole.SALES);
    const refused = await http()
      .post(`/api/inventory-counts/${completed.id}/cancel`)
      .set('Authorization', sales)
      .send({ reason: 'Zählung verworfen' })
      .expect(403);
    expect((refused.body as { message: string }).message).toBe(
      'Only users who may post stock adjustments can cancel a completed stocktake.',
    );
    const stillCompleted = await http()
      .get(`/api/inventory-counts/${completed.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((stillCompleted.body as CountBody).status).toBe('COMPLETED');
    const cancelled = await http()
      .post(`/api/inventory-counts/${completed.id}/cancel`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: '  Falscher Standort gezählt  ' })
      .expect(200);
    const cancelledBody = cancelled.body as CountBody & {
      cancelReason: string | null;
    };
    expect(cancelledBody.status).toBe('CANCELLED');
    expect(cancelledBody.cancelReason).toBe('Falscher Standort gezählt');
    const audit = await createTenantAwarePrisma(
      prisma,
      tenantId,
    ).auditLog.findFirst({
      where: {
        entity_type: 'INVENTORY_COUNT',
        entity_id: completed.id,
        source: 'inventory_count.cancel',
      },
    });
    expect(audit?.after).toMatchObject({ reason: 'Falscher Standort gezählt' });

    const draft = await createCount({}, sales);
    expect((await act(draft.id, 'cancel', 200, sales)).status).toBe(
      'CANCELLED',
    );
  });

  it('AUT-2121: cancel needs a non-blank reason and changes nothing without it', async () => {
    const created = await createCount();
    for (const body of [{}, { reason: '   ' }, { reason: 'x'.repeat(501) }]) {
      await http()
        .post(`/api/inventory-counts/${created.id}/cancel`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send(body)
        .expect(400);
    }
    const detail = await http()
      .get(`/api/inventory-counts/${created.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((detail.body as CountBody).status).toBe('DRAFT');
  });

  it('AUT-2121: a stock.adjust user cannot cancel a COMPLETED count of another site', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
    const mainSite = await tenantPrisma.site.findFirstOrThrow({
      where: { id: siteId },
    });
    const otherSite = await tenantPrisma.site.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: mainSite.legal_entity_id,
        code: 'OTHER-2121',
        name: 'Other site',
        timezone: mainSite.timezone,
        holiday_country_iso: mainSite.holiday_country_iso,
        is_active: true,
      },
    });
    const foreign = await tenantPrisma.inventoryCount.create({
      data: {
        tenant_id: tenantId,
        site_id: otherSite.id,
        count_number: 'IV-OTHER-2121',
        scope: 'SITE',
        effective_date: new Date(isoDaysFromNow(0)),
        status: 'COMPLETED',
      },
    });
    await act(foreign.id, 'cancel', 404);
    const after = await tenantPrisma.inventoryCount.findFirstOrThrow({
      where: { id: foreign.id },
    });
    expect([after.status, after.version, after.cancel_reason]).toEqual([
      'COMPLETED',
      1,
      null,
    ]);
  });

  it('scenario 5: only stock.adjust roles complete and post; SALES counts, TECH cannot', async () => {
    const completed = await countedAndCompleted(8);
    const sales = await memberBearer(TenantMemberRole.SALES);
    const tech = await memberBearer(TenantMemberRole.TECH);

    await act(completed.id, 'post', 403, sales);
    await act(completed.id, 'complete', 403, sales);
    await http()
      .post('/api/inventory-counts')
      .set('Authorization', tech)
      .send({ scope: 'SITE', effectiveDate: isoDaysFromNow(0) })
      .expect(403);
    await http()
      .get('/api/inventory-counts')
      .set('Authorization', tech)
      .expect(403);
    const created = await createCount({}, sales);
    expect(created.status).toBe('DRAFT');
    expect(await countAdjustments()).toHaveLength(0);
  });

  it('AUT-2123: ACCOUNTING reads counts (200) but every write is refused (403); TECH cannot read the detail', async () => {
    const completed = await countedAndCompleted(8);
    const posted = await act(completed.id, 'post', 200);
    expect(posted.status).toBe('POSTED');
    const accounting = await memberBearer(TenantMemberRole.ACCOUNTING);
    const tech = await memberBearer(TenantMemberRole.TECH);
    const lineId = posted.lines[0].id;

    const list = await http()
      .get('/api/inventory-counts')
      .set('Authorization', accounting)
      .expect(200);
    expect((list.body as CountBody[]).map((c) => c.id)).toContain(posted.id);
    const detail = await http()
      .get(`/api/inventory-counts/${posted.id}`)
      .set('Authorization', accounting)
      .expect(200);
    expect((detail.body as CountBody).status).toBe('POSTED');
    await http()
      .get(`/api/inventory-counts/${posted.id}`)
      .set('Authorization', tech)
      .expect(403);

    await http()
      .post('/api/inventory-counts')
      .set('Authorization', accounting)
      .send({ scope: 'SITE', effectiveDate: isoDaysFromNow(0) })
      .expect(403);
    for (const path of [
      'open',
      'lines',
      'finish',
      'cancel',
      'complete',
      'post',
      'recount',
    ]) {
      await http()
        .post(`/api/inventory-counts/${posted.id}/${path}`)
        .set('Authorization', accounting)
        .send({})
        .expect(403);
    }
    await http()
      .post(`/api/inventory-counts/${posted.id}/lines/${lineId}/entries`)
      .set('Authorization', accounting)
      .send({ quantity: 1 })
      .expect(403);
    await http()
      .get(`/api/inventory-counts/${posted.id}/posting-preview`)
      .set('Authorization', accounting)
      .expect(403);
    const after = await http()
      .get(`/api/inventory-counts/${posted.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((after.body as CountBody).status).toBe('POSTED');
  });

  it('AUT-2111: a second open count over the same bins is refused and names the other count', async () => {
    await receive(2);
    const first = await createCount();
    const second = await createCount();
    await act(first.id, 'open', 200);

    const res = await http()
      .post(`/api/inventory-counts/${second.id}/open`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(409);

    expect(res.body).toMatchObject({
      code: 'INVENTORY_COUNT_OVERLAP',
      countNumber: first.countNumber,
      countId: first.id,
    });
    expect((await act(second.id, 'cancel', 200)).status).toBe('CANCELLED');
  });

  it('AUT-2365: opening two overlapping counts at the same time lets exactly one through (10 of 10 runs)', async () => {
    await receive(2);
    for (let run = 0; run < 10; run += 1) {
      const first = await createCount();
      const second = await createCount();
      const results = await Promise.all(
        [first, second].map((count) =>
          http()
            .post(`/api/inventory-counts/${count.id}/open`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send(),
        ),
      );
      const statuses = results.map((res) => res.status).sort();
      expect(statuses).toEqual([200, 409]);
      const refused = results.find((res) => res.status === 409);
      const winner = results.find((res) => res.status === 200);
      expect(refused?.body).toMatchObject({
        code: 'INVENTORY_COUNT_OVERLAP',
        countId: (winner?.body as CountBody).id,
      });
      await act((winner?.body as CountBody).id, 'cancel', 200);
      const loserId = results[0].status === 409 ? first.id : second.id;
      await act(loserId, 'cancel', 200);
    }
  });

  it('AUT-2365: adding a line that another live count of the site holds is refused and names that count', async () => {
    const other = await createCount();
    await act(other.id, 'open', 200);
    await receive(2);
    const holder = await createCount();
    await act(holder.id, 'open', 200);

    const res = await http()
      .post(`/api/inventory-counts/${other.id}/lines`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        lines: [
          { catalogItemId: itemId, locationId: binId, addedOnScanner: true },
        ],
      })
      .expect(409);

    expect(res.body).toMatchObject({
      code: 'INVENTORY_COUNT_OVERLAP',
      countNumber: holder.countNumber,
      countId: holder.id,
    });
    const reloaded = await http()
      .get(`/api/inventory-counts/${other.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((reloaded.body as CountBody).lines).toHaveLength(0);
  });

  it('AUT-2111: after the other count is cancelled the same bins can be counted', async () => {
    await receive(2);
    const first = await createCount();
    const second = await createCount();
    await act(first.id, 'open', 200);
    await act(first.id, 'cancel', 200);

    const opened = await act(second.id, 'open', 200);

    expect(opened.status).toBe('OPEN');
  });

  it('AUT-2111: legacy overlapping counts (3 counted, expected 2) never book the difference twice', async () => {
    await receive(2);
    const first = await createCount();
    const second = await createCount();
    const openedFirst = await act(first.id, 'open', 200);
    await enter(first.id, openedFirst.lines[0].id, 3);
    await act(first.id, 'cancel', 200);
    const openedSecond = await act(second.id, 'open', 200);
    await enter(second.id, openedSecond.lines[0].id, 3);
    // Stand-in for data from before the open guard: both counts end up live and
    // completed, which the open guard now prevents through the API.
    await createTenantAwarePrisma(prisma, tenantId).inventoryCount.updateMany({
      where: { id: first.id, tenant_id: tenantId },
      data: { status: 'COUNTING' },
    });
    await act(first.id, 'complete', 200);
    await act(second.id, 'complete', 200);

    await act(first.id, 'post', 200);
    const preview = await http()
      .get(`/api/inventory-counts/${second.id}/posting-preview`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(preview.body.positionCount).toBe(0);
    expect(preview.body.alreadyBooked).toEqual([
      expect.objectContaining({
        lineId: openedSecond.lines[0].id,
        bookedByCountNumber: first.countNumber,
      }),
    ]);
    const detail = await http()
      .get(`/api/inventory-counts/${second.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(detail.body.lines[0].alreadyBookedByCountNumber).toBe(
      first.countNumber,
    );
    const res = await http()
      .post(`/api/inventory-counts/${second.id}/post`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(422);

    expect(res.body).toMatchObject({
      code: 'INVENTORY_COUNT_POSTING_ALREADY_BOOKED',
    });
    expect((await stockRow()).quantity_on_hand.toString()).toBe('3');
    expect(await countAdjustments()).toHaveLength(1);
  });

  it('AUT-2111: a manual INVENTORY_COUNT adjustment after the entry is kept and does not block posting', async () => {
    const completed = await countedAndCompleted(8);
    await http()
      .post(`/api/inventory/${itemId}/adjust`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ locationId: binId, quantity: 3, reason: 'INVENTORY_COUNT' })
      .expect(204);

    await act(completed.id, 'post', 200);

    const rows = await countAdjustments();
    expect(rows.map((row) => row.quantity.toString())).toEqual(['3', '-2']);
    expect((await stockRow()).quantity_on_hand.toString()).toBe('11');
  });

  it('AUT-2111: a live count of another site (same item, its own bin) blocks neither open nor post', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
    const mainSite = await tenantPrisma.site.findFirstOrThrow({
      where: { id: siteId },
    });
    const otherSite = await tenantPrisma.site.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: mainSite.legal_entity_id,
        code: 'OTHER',
        name: 'Other site',
        timezone: mainSite.timezone,
        holiday_country_iso: mainSite.holiday_country_iso,
        is_active: true,
      },
    });
    await receive(10);
    const foreignBin = await tenantPrisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        code: 'BIN-OTHER-SITE',
        name: 'Other site bin',
        type: LocationType.bin,
        site_id: otherSite.id,
      },
    });
    const foreign = await tenantPrisma.inventoryCount.create({
      data: {
        tenant_id: tenantId,
        site_id: otherSite.id,
        count_number: 'IV-OTHER-0',
        scope: 'SITE',
        effective_date: new Date(),
        status: 'COUNTING',
      },
    });
    await tenantPrisma.inventoryCountLine.create({
      data: {
        tenant_id: tenantId,
        count_id: foreign.id,
        site_id: otherSite.id,
        catalog_item_id: itemId,
        location_id: foreignBin.id,
        expected_qty_snapshot: new Prisma.Decimal(10),
      },
    });
    const created = await createCount();

    const opened = await act(created.id, 'open', 200);
    await enter(created.id, opened.lines[0].id, 8);
    await act(created.id, 'complete', 200);
    await act(created.id, 'post', 200);

    await expectSingleMinusTwoPosting('8');
  });

  it('AUT-2127: a Stichtag far in the future or past is refused with 400 and the range, nothing is created', async () => {
    for (const effectiveDate of [
      isoDaysFromNow(30000),
      isoDaysFromNow(-30000),
    ]) {
      const res = await http()
        .post('/api/inventory-counts')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ scope: 'SITE', effectiveDate })
        .expect(400);
      expect(res.body).toMatchObject({
        code: 'INVENTORY_COUNT_EFFECTIVE_DATE_OUT_OF_RANGE',
        minDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        maxDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      });
    }
    const list = await http()
      .get('/api/inventory-counts')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const dates = (list.body.data ?? list.body) as { effectiveDate: string }[];
    expect(dates.some((c) => c.effectiveDate === isoDaysFromNow(30000))).toBe(
      false,
    );
  });

  it('AUT-2127: today and a Stichtag two months ahead are accepted', async () => {
    await createCount({ effectiveDate: isoDaysFromNow(0) });
    await createCount({ effectiveDate: isoDaysFromNow(60) });
  });

  it('AUT-2126: preview of a count with a past Stichtag counts the site movements since then', async () => {
    await receive(10);
    const pastDay = isoDaysFromNow(-3);
    const created = await createCount({ effectiveDate: pastDay });
    const opened = await act(created.id, 'open', 200);
    await enter(created.id, opened.lines[0].id, 8);
    await act(created.id, 'complete', 200);

    const body = (await preview(created.id, 200)).body;

    expect(body.effectiveDate).toBe(pastDay);
    expect(body.movementsSinceEffectiveDate).toBeGreaterThanOrEqual(1);
  });

  it('scenario 6: two counts in a year are numbered IV-YYYY-0001 and IV-YYYY-0002', async () => {
    const year = new Date().getFullYear();

    const first = await createCount();
    const second = await createCount();

    expect(first.countNumber).toBe(`IV-${year}-0001`);
    expect(second.countNumber).toBe(`IV-${year}-0002`);
  });

  /** A count for the 1st of last month with the difference -2, ready to be posted. */
  async function pastCount() {
    const now = new Date();
    const day = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1),
    );
    await receive(10);
    const created = await createCount({
      effectiveDate: day.toISOString().slice(0, 10),
    });
    const opened = await act(created.id, 'open', 200);
    await enter(created.id, opened.lines[0].id, 8);
    await act(created.id, 'complete', 200);
    return { id: created.id, day };
  }

  const postOnCountDate = (id: string) =>
    http()
      .post(`/api/inventory-counts/${id}/post`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ postingDay: 'COUNT_DATE' });

  it('AUT-4893: books on the count date, keeps real time and order, and a reversal has its own day', async () => {
    const { id, day } = await pastCount();
    const isoDay = day.toISOString().slice(0, 10);
    const before = Date.now();
    await receive(3);

    const posted = await postOnCountDate(id).expect(200);

    expect(posted.body.postingDate).toBe(isoDay);
    await expectSingleMinusTwoPosting('11');
    const [row] = await countAdjustments();
    expect(row.posting_date).toEqual(day);
    expect(row.createdAt.getTime()).toBeGreaterThanOrEqual(before - 5000);
    const history = await http()
      .get(`/api/inventory/${itemId}/history`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(JSON.stringify(history.body)).toContain(
      `"posting_date":"${isoDay}"`,
    );

    await http()
      .post(`/api/inventory/transactions/${row.id}/reverse`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({})
      .expect((response) => expect(response.status).toBeLessThan(300));
    expect((await countAdjustments())[1].posting_date).toBeNull();
  });

  it('AUT-4893: a lock date set while posting refuses the count date; today still works', async () => {
    // The lock is a row lock, and only provisioned tenants have the row.
    await openAccountingExportFinancePeriod(
      createTenantAwarePrisma(prisma, tenantId),
      tenantId,
    );
    const { id, day } = await pastCount();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let held: () => void = () => undefined;
    const holding = new Promise<void>((resolve) => {
      held = resolve;
    });
    const locking = runWithTenantContext(tenantId, () =>
      prisma.$transaction(
        async (tx) => {
          await tx.financeSettings.updateMany({
            where: { tenant_id: tenantId },
            data: { lock_date: day },
          });
          await tx.legalEntityFinanceSettings.updateMany({
            where: { tenant_id: tenantId },
            data: { lock_date: day },
          });
          held();
          await gate;
        },
        { timeout: 20_000 },
      ),
    );
    await holding;
    const posting = postOnCountDate(id).then((response) => response);
    await new Promise((resolve) => setTimeout(resolve, 800));
    release();
    await locking;

    const refused = await posting;
    expect(refused.status).toBe(422);
    expect(refused.body.code).toBe('FISCAL_PERIOD_LOCKED');
    expect(await countAdjustments()).toHaveLength(0);
    const preview = await http()
      .get(`/api/inventory-counts/${id}/posting-preview`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(preview.body).toMatchObject({
      countDateBookable: false,
      countDateLockedUntil: day.toISOString().slice(0, 10),
    });
    await act(id, 'post', 200);
    await expectSingleMinusTwoPosting('8');
  });

  it('anti-criterion: posted ledger rows are dated now, not by the effective date', async () => {
    await receive(10);
    const pastDay = isoDaysFromNow(-300);
    const created = await createCount({ effectiveDate: pastDay });
    const opened = await act(created.id, 'open', 200);
    await enter(created.id, opened.lines[0].id, 8);
    await act(created.id, 'complete', 200);
    const before = Date.now();

    await act(created.id, 'post', 200);

    const [row] = await countAdjustments();
    expect(row.createdAt.getTime()).toBeGreaterThanOrEqual(before - 5000);
    expect(row.createdAt.toISOString().slice(0, 10)).not.toBe(pastDay);
    const detail = await http()
      .get(`/api/inventory-counts/${created.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(detail.body.effectiveDate).toBe(pastDay);
  });

  it('AUT-2553: a fractional count of a piece part is refused with 400 and writes no entry', async () => {
    await receive(10);
    const created = await createCount();
    const opened = await act(created.id, 'open', 200);
    const lineId = opened.lines[0].id;

    const res = await http()
      .post(`/api/inventory-counts/${created.id}/lines/${lineId}/entries`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ quantity: 2.5 })
      .expect(400);

    expect(res.body).toMatchObject({ code: 'STOCK_QUANTITY_NOT_WHOLE' });
    const entries = await createTenantAwarePrisma(
      prisma,
      tenantId,
    ).inventoryCountEntry.count({ where: { line_id: lineId } });
    expect(entries).toBe(0);
  });

  it('AUT-2553: a fractional count of a litre part is accepted', async () => {
    await createTenantAwarePrisma(prisma, tenantId).catalogItem.update({
      where: { id: itemId },
      data: { unit: 'l' },
    });
    await receive(10);
    const created = await createCount();
    const opened = await act(created.id, 'open', 200);

    const counted = await enter(created.id, opened.lines[0].id, 2.5);

    expect(counted.lines[0].countedQty).toBe('2.5');
  });

  it('anti-criterion: count entries are never updated or deleted, negative quantities are refused', async () => {
    await receive(10);
    const created = await createCount();
    const opened = await act(created.id, 'open', 200);
    await enter(created.id, opened.lines[0].id, 8);

    await expect(
      prisma.$executeRaw(
        Prisma.sql`UPDATE "inventory_count_entries" SET "quantity" = 1 WHERE "tenant_id" = ${tenantId}`,
      ),
    ).rejects.toThrow(/append-only/);
    await expect(
      prisma.$executeRaw(
        Prisma.sql`DELETE FROM "inventory_count_entries" WHERE "tenant_id" = ${tenantId}`,
      ),
    ).rejects.toThrow(/append-only/);
    await enter(created.id, opened.lines[0].id, -1, 400);
  });

  it('refuses an oversized count entry with 400 STOCK_QUANTITY_TOO_LARGE, not 500', async () => {
    await receive(10);
    const created = await createCount();
    const opened = await act(created.id, 'open', 200);
    const res = await http()
      .post(
        `/api/inventory-counts/${created.id}/lines/${opened.lines[0].id}/entries`,
      )
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ quantity: 99_999_999 })
      .expect(400);
    expect(res.body).toMatchObject({
      code: 'STOCK_QUANTITY_TOO_LARGE',
      max: '100000',
    });
  });

  it('guards transitions: posting an open count answers 409 INVENTORY_COUNT_INVALID_STATE', async () => {
    const created = await createCount();
    await act(created.id, 'open', 200);

    const res = await http()
      .post(`/api/inventory-counts/${created.id}/post`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(409);

    expect(res.body.code).toBe('INVENTORY_COUNT_INVALID_STATE');
    await act(created.id, 'open', 409);
  });

  it('empty state: a count over a site without stock opens with no lines and cannot be completed before counting', async () => {
    const created = await createCount();
    const opened = await act(created.id, 'open', 200);

    expect(opened.lines).toEqual([]);
    await act(created.id, 'complete', 409);
  });

  it('blind count hides expected quantities until completion; finishing a counter keeps the status', async () => {
    await receive(10);
    const created = await createCount({ blindCount: true });
    const opened = await act(created.id, 'open', 200);
    expect(opened.lines[0].expectedQtySnapshot).toBeNull();

    const counted = await enter(created.id, opened.lines[0].id, 10);
    const finished = await act(created.id, 'finish', 200);
    expect(finished.status).toBe(counted.status);
    expect(finished.finishedCounterIds).toHaveLength(1);

    const completed = await act(created.id, 'complete', 200);
    expect(completed.lines[0].expectedQtySnapshot).toBe('10');
  });

  it('adds a scanner line for stock outside the snapshot and posts its difference', async () => {
    const created = await createCount();
    await act(created.id, 'open', 200);
    const added = await http()
      .post(`/api/inventory-counts/${created.id}/lines`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        lines: [
          { catalogItemId: itemId, locationId: binId, addedOnScanner: true },
        ],
      })
      .expect(201);
    const line = (added.body as CountBody).lines[0];
    expect(line).toMatchObject({
      addedOnScanner: true,
      expectedQtySnapshot: '0',
    });

    await enter(created.id, line.id, 4);
    await act(created.id, 'complete', 200);
    await act(created.id, 'post', 200);

    const rows = await countAdjustments();
    expect(rows[0].quantity.toString()).toBe('4');
    expect((await stockRow()).quantity_on_hand.toString()).toBe('4');
  });

  it('AUT-2119: a web addition is marked, counted and refused for roles without stock.count', async () => {
    const created = await createCount();
    await act(created.id, 'open', 200);
    const tech = await memberBearer(TenantMemberRole.TECH);
    await http()
      .post(`/api/inventory-counts/${created.id}/lines`)
      .set('Authorization', tech)
      .send({
        lines: [{ catalogItemId: itemId, locationId: binId, addedOnWeb: true }],
      })
      .expect(403);

    const added = await http()
      .post(`/api/inventory-counts/${created.id}/lines`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        lines: [{ catalogItemId: itemId, locationId: binId, addedOnWeb: true }],
      })
      .expect(201);
    const line = (added.body as CountBody).lines[0];
    expect(line).toMatchObject({
      addedOnWeb: true,
      addedOnScanner: false,
      expectedQtySnapshot: '0',
    });
    const counted = await enter(created.id, line.id, 2);
    expect(counted.lines[0]).toMatchObject({
      addedOnWeb: true,
      countedQty: '2',
    });
  });

  it('AUT-2118: lines come back in walking order (bin natural, then part number) on open and on every reload', async () => {
    const tp = createTenantAwarePrisma(prisma, tenantId);
    // Created in a non-walking order on purpose: GEN, A10, A2 (twice, SKU descending), A2.
    const rows = [
      { bin: 'W-GEN', sku: 'W-5' },
      { bin: 'W-A10', sku: 'W-1' },
      { bin: 'W-A2', sku: 'W-4' },
      { bin: 'W-A2', sku: 'W-2' },
    ];
    const binIds = new Map<string, string>();
    const itemIds: string[] = [];
    for (const row of rows) {
      if (!binIds.has(row.bin)) {
        const bin = await tp.storageLocation.create({
          data: {
            tenant_id: tenantId,
            code: row.bin,
            name: row.bin,
            type: LocationType.bin,
            site_id: siteId,
          },
        });
        binIds.set(row.bin, bin.id);
      }
      const item = await tp.catalogItem.create({
        data: {
          tenant_id: tenantId,
          sku: row.sku,
          name: `Part ${row.sku}`,
          cost_price: 5,
          retail_price: 9,
        },
      });
      itemIds.push(item.id);
      await http()
        .post(`/api/inventory/${item.id}/receive`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ locationId: binIds.get(row.bin), quantity: 3 })
        .expect(204);
    }
    const created = await createCount({ scope: 'ITEM_LIST', itemIds });
    const opened = await act(created.id, 'open', 200);
    const expected = ['W-2', 'W-4', 'W-1', 'W-5']; // A2 (W-2, W-4), A10, GEN

    expect(opened.lines.map((line) => line.sku)).toEqual(expected);
    for (let reload = 0; reload < 2; reload += 1) {
      const res = await http()
        .get(`/api/inventory-counts/${created.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect((res.body as CountBody).lines.map((line) => line.sku)).toEqual(
        expected,
      );
    }
  });

  it('scopes a count to a location subtree or an item list and rejects inconsistent input', async () => {
    await receive(10);
    const warehouse = await createTenantAwarePrisma(
      prisma,
      tenantId,
    ).storageLocation.findFirstOrThrow({
      where: { code: 'WH-COUNT' },
    });
    const otherBin = await createTenantAwarePrisma(
      prisma,
      tenantId,
    ).storageLocation.create({
      data: {
        tenant_id: tenantId,
        code: 'BIN-OUTSIDE',
        name: 'Outside bin',
        type: LocationType.bin,
        site_id: siteId,
      },
    });
    await http()
      .post(`/api/inventory/${itemId}/receive`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ locationId: otherBin.id, quantity: 5 })
      .expect(204);

    const subtree = await createCount({
      scope: 'LOCATION_SUBTREE',
      rootLocationId: warehouse.id,
      description: '  Jahresinventur Regal A ',
    });
    expect(subtree).toMatchObject({
      description: 'Jahresinventur Regal A',
      rootLocationId: warehouse.id,
      rootLocationCode: 'WH-COUNT',
    });
    const listed = await http()
      .get('/api/inventory-counts')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(
      (listed.body as CountBody[]).find((row) => row.id === subtree.id),
    ).toMatchObject({
      description: 'Jahresinventur Regal A',
      rootLocationCode: 'WH-COUNT',
    });
    const opened = await act(subtree.id, 'open', 200);
    expect(opened.lines.map((entry) => entry.expectedQtySnapshot)).toEqual([
      '10',
    ]);
    // Overlapping live counts are refused (AUT-2111), so the next scope starts after this one.
    await act(subtree.id, 'cancel', 200);

    const itemList = await createCount({
      scope: 'ITEM_LIST',
      itemIds: [itemId],
    });
    expect((await act(itemList.id, 'open', 200)).lines).toHaveLength(2);

    await http()
      .post('/api/inventory-counts')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ scope: 'WAREHOUSE', effectiveDate: isoDaysFromNow(0) })
      .expect(400);
    await http()
      .post('/api/inventory-counts')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        scope: 'SITE',
        itemIds: [itemId],
        effectiveDate: isoDaysFromNow(0),
      })
      .expect(400);
  });

  it('answers 404 and changes nothing for a count of another site on open, cancel, complete, post, preview and protocol', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
    const mainSite = await tenantPrisma.site.findFirstOrThrow({
      where: { id: siteId },
    });
    const otherSite = await tenantPrisma.site.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: mainSite.legal_entity_id,
        code: 'OTHER',
        name: 'Other site',
        timezone: mainSite.timezone,
        holiday_country_iso: mainSite.holiday_country_iso,
        is_active: true,
      },
    });
    const statuses = ['DRAFT', 'COUNTING', 'COMPLETED'] as const;
    const foreign = await Promise.all(
      statuses.map((status, index) =>
        tenantPrisma.inventoryCount.create({
          data: {
            tenant_id: tenantId,
            site_id: otherSite.id,
            count_number: `IV-OTHER-${index}`,
            scope: 'SITE',
            effective_date: new Date(isoDaysFromNow(0)),
            status,
          },
        }),
      ),
    );

    await act(foreign[0].id, 'open', 404);
    await act(foreign[0].id, 'cancel', 404);
    await act(foreign[1].id, 'complete', 404);
    await act(foreign[2].id, 'post', 404);
    await preview(foreign[2].id, 404);
    await protocol(foreign[2].id, `Bearer ${adminToken}`, 404);

    const after = await tenantPrisma.inventoryCount.findMany({
      where: { site_id: otherSite.id },
      orderBy: { count_number: 'asc' },
    });
    expect(after.map((count) => [count.status, count.version])).toEqual([
      ['DRAFT', 1],
      ['COUNTING', 1],
      ['COMPLETED', 1],
    ]);
    expect(await tenantPrisma.inventoryCountLine.count()).toBe(0);
  });

  it('posts a site count with many lines in one go', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
    const lineCount = 60;
    const bins = await Promise.all(
      Array.from({ length: lineCount }, (_, index) =>
        tenantPrisma.storageLocation.create({
          data: {
            tenant_id: tenantId,
            code: `BIN-BULK-${index}`,
            name: `Bulk bin ${index}`,
            type: LocationType.bin,
            site_id: siteId,
          },
        }),
      ),
    );
    await tenantPrisma.inventoryStock.createMany({
      data: bins.map((bin) => ({
        tenant_id: tenantId,
        site_id: siteId,
        catalog_item_id: itemId,
        location_id: bin.id,
        quantity_on_hand: 10,
      })),
    });
    const created = await createCount();
    const opened = await act(created.id, 'open', 200);
    expect(opened.lines).toHaveLength(lineCount);
    for (const line of opened.lines) {
      await enter(created.id, line.id, 7);
    }
    await act(created.id, 'complete', 200);

    await act(created.id, 'post', 200);

    const rows = await countAdjustments();
    expect(rows).toHaveLength(lineCount);
    expect(rows.every((row) => row.quantity.toString() === '-3')).toBe(true);
  });

  it('posting waits for an in-flight ledger move on the counted stock and still writes -2', async () => {
    const completed = await countedAndCompleted(8);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let held: () => void = () => undefined;
    const holding = new Promise<void>((resolve) => {
      held = resolve;
    });
    const inFlight = runWithTenantContext(
      tenantId,
      () =>
        prisma.$transaction(
          async (tx) => {
            await app.get(LedgerService).recordTransactions(
              [
                {
                  itemId,
                  locationId: binId,
                  quantity: 3,
                  type: 'PURCHASE_RECEIPT',
                  referenceId: 'in-flight',
                },
              ],
              tx,
            );
            held();
            await gate;
          },
          { timeout: 20_000 },
        ),
      { userId: testTenant.firebaseUid, activeSiteId: siteId },
    );
    await holding;

    let postDone = false;
    const posting = act(completed.id, 'post', 200).then((body) => {
      postDone = true;
      return body;
    });
    await new Promise((resolve) => setTimeout(resolve, 800));
    expect(postDone).toBe(false);
    release();
    await inFlight;
    await posting;

    await expectSingleMinusTwoPosting('11');
  });

  it('AUT-3154: an in-flight move into a counted bin without a stock row is not booked twice', async () => {
    await receive(10);
    const emptyBinId = (
      await createTenantAwarePrisma(prisma, tenantId).storageLocation.create({
        data: {
          tenant_id: tenantId,
          code: 'BIN-COUNT-2',
          name: 'Empty bin',
          type: LocationType.bin,
          site_id: siteId,
        },
      })
    ).id;
    const created = await createCount();
    const opened = await act(created.id, 'open', 200);
    const added = await http()
      .post(`/api/inventory-counts/${created.id}/lines`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        lines: [
          { catalogItemId: itemId, locationId: emptyBinId, addedOnWeb: true },
        ],
      })
      .expect(201);
    const emptyLine = (added.body as CountBody).lines.find(
      (line) => line.locationCode === 'BIN-COUNT-2',
    )!;
    await enter(created.id, opened.lines[0].id, 10);
    await enter(created.id, emptyLine.id, 0);
    await act(created.id, 'complete', 200);

    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let held: () => void = () => undefined;
    const holding = new Promise<void>((resolve) => {
      held = resolve;
    });
    const inFlight = runWithTenantContext(
      tenantId,
      () =>
        prisma.$transaction(
          async (tx) => {
            await app.get(StockMoveService).moveWithinSite(
              {
                itemId,
                fromLocationId: binId,
                toLocationId: emptyBinId,
                quantity: 5,
              },
              tx,
            );
            held();
            await gate;
          },
          { timeout: 20_000 },
        ),
      { userId: testTenant.firebaseUid, activeSiteId: siteId },
    );
    // A failing move rejects here with its own error instead of never signalling.
    await Promise.race([holding, inFlight]);

    let postDone = false;
    const posting = act(created.id, 'post', 200).then((body) => {
      postDone = true;
      return body;
    });
    await new Promise((resolve) => setTimeout(resolve, 800));
    expect(postDone).toBe(false);
    release();
    await inFlight;
    await posting;

    expect(await countAdjustments()).toHaveLength(0);
    const stocks = await createTenantAwarePrisma(
      prisma,
      tenantId,
    ).inventoryStock.findMany({ where: { catalog_item_id: itemId } });
    expect(
      Object.fromEntries(
        stocks.map((row) => [row.location_id, row.quantity_on_hand.toString()]),
      ),
    ).toEqual({ [binId]: '5', [emptyBinId]: '5' });
  });

  it('posting and a goods receipt for the same stock run side by side without a deadlock', async () => {
    const completed = await countedAndCompleted(8);

    await Promise.all([act(completed.id, 'post', 200), receive(3)]);

    const rows = await countAdjustments();
    expect(rows).toHaveLength(1);
    expect(rows[0].quantity.toString()).toBe('-2');
    expect((await stockRow()).quantity_on_hand.toString()).toBe('11');
  });

  it('cancels a completed count without ledger rows', async () => {
    const completed = await countedAndCompleted(8);

    const cancelled = await act(completed.id, 'cancel', 200);

    expect(cancelled.status).toBe('CANCELLED');
    expect(await countAdjustments()).toHaveLength(0);
    await act(completed.id, 'post', 409);
  });

  it('AUT-2115: a completed count goes back to COUNTING for one line, keeps entries, audits, and posts the recount', async () => {
    const completed = await countedAndCompleted(25);
    const lineId = completed.lines[0].id;

    const reopened = await recount(completed.id, [lineId]);

    expect(reopened.status).toBe('COUNTING');
    expect(reopened.finishedCounterIds).toEqual([]);
    expect(reopened.lines[0].recountRequested).toBe(true);
    expect(reopened.lines[0].entries).toHaveLength(1);
    const audit = await createTenantAwarePrisma(
      prisma,
      tenantId,
    ).auditLog.findFirst({
      where: {
        entity_type: 'INVENTORY_COUNT',
        entity_id: completed.id,
        source: 'inventory_count.recount_request',
      },
    });
    expect(audit?.after).toMatchObject({ lineIds: [lineId] });

    const recounted = await enter(completed.id, lineId, 6);
    expect(recounted.lines[0].recountRequested).toBe(false);
    expect(recounted.lines[0].entries).toHaveLength(2);
    await act(completed.id, 'complete', 200);
    await act(completed.id, 'post', 200);
    expect((await stockRow()).quantity_on_hand.toString()).toBe('6');
  });

  it('AUT-2115: completing again clears a recount mark that was not worked off, so the line can be sent back again', async () => {
    const completed = await countedAndCompleted(25);
    const lineId = completed.lines[0].id;
    await recount(completed.id, [lineId]);

    const again = await act(completed.id, 'complete', 200);

    expect(again.status).toBe('COMPLETED');
    expect(again.lines[0].recountRequested).toBe(false);
    const second = await recount(completed.id, [lineId]);
    expect(second.lines[0].recountRequested).toBe(true);
  });

  it('AUT-2115: recount is refused unless the count is COMPLETED, for foreign lines and for non-adjust roles', async () => {
    await receive(10);
    const created = await createCount();
    const opened = await act(created.id, 'open', 200);
    await recount(created.id, [opened.lines[0].id], 409);
    await enter(created.id, opened.lines[0].id, 10);
    await act(created.id, 'complete', 200);
    await recount(created.id, [randomUUID()], 400);
    const sales = await memberBearer(TenantMemberRole.SALES);
    await recount(created.id, [opened.lines[0].id], 403, sales);
    expect((await act(created.id, 'cancel', 200)).status).toBe('CANCELLED');
    await recount(created.id, [opened.lines[0].id], 409);
  });

  /** A site count over two bins with 10 each; only the first line is counted, so the second stays open. */
  async function countWithOneUncountedLine(): Promise<CountBody> {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
    const firstBin = await tenantPrisma.storageLocation.findFirstOrThrow({
      where: { id: binId },
    });
    const secondBin = await tenantPrisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        parent_id: firstBin.parent_id,
        code: 'BIN-COUNT-2',
        name: 'Count bin 2',
        type: LocationType.bin,
        site_id: siteId,
      },
    });
    await receive(10);
    await http()
      .post(`/api/inventory/${itemId}/receive`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ locationId: secondBin.id, quantity: 10 })
      .expect(204);
    const created = await createCount();
    const opened = await act(created.id, 'open', 200);
    expect(opened.lines).toHaveLength(2);
    await enter(created.id, opened.lines[0].id, 10);
    return opened;
  }

  it('AUT-2114: completing with an uncounted line is refused with a 409 that names how many', async () => {
    const opened = await countWithOneUncountedLine();

    const res = await http()
      .post(`/api/inventory-counts/${opened.id}/complete`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(409);

    expect(res.body).toMatchObject({
      code: 'INVENTORY_COUNT_UNCOUNTED_LINES',
      uncountedCount: '1',
    });
    const detail = await http()
      .get(`/api/inventory-counts/${opened.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect((detail.body as CountBody).status).toBe('COUNTING');
    expect(await countAdjustments()).toHaveLength(0);
  });

  it('AUT-2368: a real 0 entered through the entry endpoint is stored as not assumed', async () => {
    const opened = await countWithOneUncountedLine();

    const entered = await enter(opened.id, opened.lines[0].id, 0);

    const line = entered.lines.find((l) => l.id === opened.lines[0].id);
    expect(line?.countedQty).toBe('0');
    expect(line?.entries.at(-1)).toMatchObject({
      quantity: '0',
      assumedZero: false,
    });
  });

  it('AUT-2114: uncountedAsZero records a 0 entry per uncounted line and posting books it', async () => {
    const opened = await countWithOneUncountedLine();

    const res = await http()
      .post(`/api/inventory-counts/${opened.id}/complete`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ uncountedAsZero: true })
      .expect(200);

    const body = res.body as CountBody;
    expect(body.status).toBe('COMPLETED');
    const [counted, uncounted] = [
      body.lines.find((line) => line.id === opened.lines[0].id),
      body.lines.find((line) => line.id === opened.lines[1].id),
    ];
    expect(counted?.countedQty).toBe('10');
    expect(uncounted?.countedQty).toBe('0');
    expect(uncounted?.entries.map((entry) => entry.quantity)).toEqual(['0']);
    expect(uncounted?.entries.map((entry) => entry.assumedZero)).toEqual([
      true,
    ]);
    expect(counted?.entries.map((entry) => entry.assumedZero)).toEqual([false]);

    await act(opened.id, 'post', 200);
    const rows = await countAdjustments();
    expect(rows).toHaveLength(1);
    expect(rows[0].quantity.toString()).toBe('-10');
  });

  it('AUT-2114: uncountedAsZero on a count with 300 uncounted lines completes within one request', async () => {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
    const firstBin = await tenantPrisma.storageLocation.findFirstOrThrow({
      where: { id: binId },
    });
    await receive(10);
    const created = await createCount();
    const opened = await act(created.id, 'open', 200);
    await enter(created.id, opened.lines[0].id, 10);
    const bins = await Promise.all(
      Array.from({ length: 300 }, (_, index) =>
        tenantPrisma.storageLocation.create({
          data: {
            tenant_id: tenantId,
            parent_id: firstBin.parent_id,
            code: `BIN-BULK-${index}`,
            name: `Bulk bin ${index}`,
            type: LocationType.bin,
            site_id: siteId,
          },
        }),
      ),
    );
    for (const batch of [bins.slice(0, 150), bins.slice(150)]) {
      await http()
        .post(`/api/inventory-counts/${created.id}/lines`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          lines: batch.map((bin) => ({
            catalogItemId: itemId,
            locationId: bin.id,
          })),
        })
        .expect(201);
    }

    const res = await http()
      .post(`/api/inventory-counts/${created.id}/complete`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ uncountedAsZero: true })
      .expect(200);

    const body = res.body as CountBody;
    expect(body.status).toBe('COMPLETED');
    expect(body.lines).toHaveLength(301);
    expect(body.lines.every((line) => line.countedQty !== null)).toBe(true);
    expect(body.lines.filter((line) => line.entries.length === 1)).toHaveLength(
      301,
    );
  });

  it('AUT-2114: a fully counted count still completes without a decision', async () => {
    const completed = await countedAndCompleted(8);

    expect(completed.status).toBe('COMPLETED');
  });

  it('AUT-3156: backdated countedAt diffs against on-hand at count time (48 counted, 1 issued, entered later -> diff 0)', async () => {
    await receive(48);
    const created = await createCount();
    const opened = await act(created.id, 'open', 200);
    // Paper count happens after opening, before the subsequent issue.
    await new Promise((resolve) => setTimeout(resolve, 25));
    const countedAt = new Date().toISOString();
    await new Promise((resolve) => setTimeout(resolve, 25));

    await http()
      .post(`/api/inventory/${itemId}/adjust`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ locationId: binId, quantity: -1, reason: 'SHRINKAGE' })
      .expect(204);

    const enteredRes = await http()
      .post(
        `/api/inventory-counts/${created.id}/lines/${opened.lines[0].id}/entries`,
      )
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ quantity: 48, countedAt })
      .expect(201);

    const entered = enteredRes.body as CountBody;
    expect(entered.lines[0]).toMatchObject({
      expectedQtySnapshot: '48',
      onHandAtCount: '48',
      bookingDifference: '0',
      movedBetweenCountAndEntry: '-1',
      countedQty: '48',
    });
    expect(entered.lines[0].entries[0].countedAt).toBe(countedAt);
    expect(
      new Date(entered.lines[0].entries[0].createdAt ?? 0).getTime(),
    ).toBeGreaterThan(new Date(countedAt).getTime());

    const completed = await act(created.id, 'complete', 200);
    expect(completed.lines[0].bookingDifference).toBe('0');

    await act(created.id, 'post', 200);
    const postedCountAdjustments = (await countAdjustments()).filter(
      (row) => row.reason === 'INVENTORY_COUNT',
    );
    expect(postedCountAdjustments).toHaveLength(0);
    expect((await stockRow()).quantity_on_hand.toString()).toBe('47');
  });

  it('AUT-3156: rejects countedAt before openedAt or in the future with INVENTORY_COUNT_COUNTED_AT_OUT_OF_RANGE', async () => {
    await receive(10);
    const created = await createCount();
    const opened = await act(created.id, 'open', 200);
    const openedAtMs = new Date(opened.openedAt!).getTime();

    const beforeOpen = await http()
      .post(
        `/api/inventory-counts/${created.id}/lines/${opened.lines[0].id}/entries`,
      )
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        quantity: 10,
        countedAt: new Date(openedAtMs - 60_000).toISOString(),
      })
      .expect(400);
    expect(beforeOpen.body).toMatchObject({
      code: 'INVENTORY_COUNT_COUNTED_AT_OUT_OF_RANGE',
    });

    const inFuture = await http()
      .post(
        `/api/inventory-counts/${created.id}/lines/${opened.lines[0].id}/entries`,
      )
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        quantity: 10,
        countedAt: new Date(Date.now() + 3_600_000).toISOString(),
      })
      .expect(400);
    expect(inFuture.body).toMatchObject({
      code: 'INVENTORY_COUNT_COUNTED_AT_OUT_OF_RANGE',
    });
  });

  it('AUT-3167: resending a queued entry writes one entry, even after the count was completed', async () => {
    await receive(10);
    const created = await createCount();
    const opened = await act(created.id, 'open', 200);
    const url = `/api/inventory-counts/${created.id}/lines/${opened.lines[0].id}/entries`;
    const send = (quantity: number, clientEntryId: string, expected = 201) =>
      http()
        .post(url)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ quantity, clientEntryId })
        .expect(expected);

    const clientEntryId = randomUUID();
    const [first, parallel] = await Promise.all([
      send(9, clientEntryId),
      send(9, clientEntryId),
    ]);
    expect((first.body as CountBody).lines[0].entries).toHaveLength(1);
    expect((parallel.body as CountBody).lines[0].entries).toHaveLength(1);

    await act(created.id, 'complete', 200);
    const replay = await send(9, clientEntryId);
    expect((replay.body as CountBody).lines[0].entries).toHaveLength(1);

    await send(7, clientEntryId, 409);
    await send(7, randomUUID(), 409);
  });

  it('AUT-3167: a queued entry older than a newer count or recount request is refused', async () => {
    await receive(10);
    const created = await createCount();
    const opened = await act(created.id, 'open', 200);
    const lineId = opened.lines[0].id;
    const countedAt = new Date().toISOString();
    await new Promise((resolve) => setTimeout(resolve, 25));
    const sendQueued = () =>
      http()
        .post(`/api/inventory-counts/${created.id}/lines/${lineId}/entries`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          quantity: 4,
          countedAt,
          queued: true,
          clientEntryId: randomUUID(),
        })
        .expect(409);

    await enter(created.id, lineId, 9);
    const refused = await sendQueued();
    expect(refused.body).toMatchObject({
      code: 'INVENTORY_COUNT_ENTRY_OUTDATED',
    });

    const completed = await act(created.id, 'complete', 200);
    expect(completed.lines[0]).toMatchObject({ countedQty: '9' });
    await recount(created.id, [lineId]);
    const again = await sendQueued();
    expect(again.body).toMatchObject({
      code: 'INVENTORY_COUNT_ENTRY_OUTDATED',
    });
  });

  async function seedStagedOrderInTote(
    orderNumber = 'WO-2026-0070',
    toteCode = 'VIE-TOTE-01',
    qty = 2,
  ) {
    const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
    const bin = await tenantPrisma.storageLocation.findFirstOrThrow({
      where: { id: binId },
    });
    const tote = await tenantPrisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        parent_id: bin.parent_id,
        code: toteCode,
        name: `Kiste ${toteCode}`,
        type: LocationType.staging_tote,
      },
    });
    // Tote stock is booked by picking and goods receipt, never by a manual receipt (AUT-3136).
    await runWithTenantContext(
      tenantId,
      () =>
        app.get(LedgerService).recordTransactions([
          {
            itemId,
            locationId: tote.id,
            quantity: qty,
            type: 'PURCHASE_RECEIPT',
            referenceId: 'count-tote-seed',
            costBasis: 5,
          },
        ]),
      { userId: testTenant.firebaseUid, activeSiteId: siteId },
    );
    const vehicle = await tenantPrisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'VW',
        model: 'Golf',
        year: 2022,
        plate: `W-${orderNumber.slice(-4)}`,
        vin: `WVWZZZ1KZ${orderNumber.replace(/[^A-Z0-9]/g, '').slice(-8)}`,
        inventory_role: 'CUSTOMER',
      },
    });
    const order = await tenantPrisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        vehicle_id: vehicle.id,
        order_number: orderNumber,
        status: WorkshopOrderStatus.IN_PROGRESS,
        staging_location_id: tote.id,
      },
    });
    const task = await tenantPrisma.workshopTask.create({
      data: {
        tenant_id: tenantId,
        workshop_order_id: order.id,
        title: 'Filter tauschen',
      },
    });
    const lineItem = await tenantPrisma.workshopTaskLineItem.create({
      data: {
        tenant_id: tenantId,
        workshop_task_id: task.id,
        type: WorkshopLineItemType.PART,
        item_no: 'COUNT-PART-001',
        description: 'Oil Filter',
        quantity: new Prisma.Decimal(qty),
        unit_price: new Prisma.Decimal(10),
        catalog_item_id: itemId,
        part_execution_status: WorkshopPartLineExecutionStatus.STAGED,
      },
    });
    await tenantPrisma.partsReservation.create({
      data: {
        tenant_id: tenantId,
        workshop_task_line_item_id: lineItem.id,
        kind: PartsReservationKind.ON_HAND,
        status: PartsReservationStatus.STAGED,
        quantity: new Prisma.Decimal(qty),
        quantity_staged: new Prisma.Decimal(qty),
        tote_cost_basis: new Prisma.Decimal(5),
      },
    });
    return { tote, order, task, lineItem };
  }

  it('AUT-3153: staging tote lines expose the order link, uncountedAsZero skips them, and issuing succeeds after posting', async () => {
    await receive(5);
    const { tote, order, task, lineItem } = await seedStagedOrderInTote(
      'WO-2026-0070',
      'VIE-TOTE-01',
      2,
    );

    const created = await createCount();
    const opened = await act(created.id, 'open', 200);
    const binLine = opened.lines.find((l) => l.locationCode === 'BIN-COUNT-1')!;
    const toteLine = opened.lines.find(
      (l) => l.locationCode === 'VIE-TOTE-01',
    )!;

    expect(toteLine.stagingOrderId).toBe(order.id);
    expect(toteLine.stagingOrderNumber).toBe('WO-2026-0070');
    expect(toteLine.hasStagedParts).toBe(true);
    expect(binLine.stagingOrderId).toBeNull();
    expect(binLine.stagingOrderNumber).toBeNull();
    expect(binLine.hasStagedParts).toBe(false);

    // Count the regular bin as 4 (diff -1), leave the staging tote uncounted.
    await enter(created.id, binLine.id, 4);

    // Complete with uncountedAsZero: the staging tote is NOT set to 0.
    const completedRes = await http()
      .post(`/api/inventory-counts/${created.id}/complete`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ uncountedAsZero: true })
      .expect(200);
    const completed = completedRes.body as CountBody;
    const completedTote = completed.lines.find((l) => l.id === toteLine.id)!;
    expect(completedTote.countedQty).toBeNull();
    expect(completedTote.entries).toEqual([]);

    await act(created.id, 'post', 200);

    const toteStock = await createTenantAwarePrisma(
      prisma,
      tenantId,
    ).inventoryStock.findFirstOrThrow({
      where: { catalog_item_id: itemId, location_id: tote.id },
    });
    expect(toteStock.quantity_on_hand.toString()).toBe('2');

    // Issuing the staged part to the workshop order succeeds.
    await http()
      .post(
        `/api/workshop/orders/${order.id}/tasks/${task.id}/line-items/${lineItem.id}/issue`,
      )
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
  });

  it('AUT-3153: posting below staged quantity in a tote is rejected with 422 and issuing still succeeds', async () => {
    const { tote, order, task, lineItem } = await seedStagedOrderInTote(
      'WO-2026-0071',
      'VIE-TOTE-02',
      2,
    );

    const created = await createCount();
    const opened = await act(created.id, 'open', 200);
    const toteLine = opened.lines.find(
      (l) => l.locationCode === 'VIE-TOTE-02',
    )!;

    await enter(created.id, toteLine.id, 0);
    await act(created.id, 'complete', 200);

    const res = await http()
      .post(`/api/inventory-counts/${created.id}/post`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(422);

    expect(res.body.code).toBe('INVENTORY_COUNT_POSTING_BELOW_RESERVED');
    expect(res.body.blockedLines).toContain('VIE-TOTE-02');

    const toteStock = await createTenantAwarePrisma(
      prisma,
      tenantId,
    ).inventoryStock.findFirstOrThrow({
      where: { catalog_item_id: itemId, location_id: tote.id },
    });
    expect(toteStock.quantity_on_hand.toString()).toBe('2');

    await http()
      .post(
        `/api/workshop/orders/${order.id}/tasks/${task.id}/line-items/${lineItem.id}/issue`,
      )
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
  });
});
