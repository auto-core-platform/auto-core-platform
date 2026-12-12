import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { TyreStorageClock } from '../src/tyre-storage/tyre-storage.clock.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  callSoapOperation,
  linkScannerUser,
  mapScannerStorage,
  seedScannerIntegration,
  type SeededScanner,
} from './helpers/scanner-fixtures.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import { testTyreSetNumber } from './tyre-set-number-fixture.js';

const asList = <T>(value: T | T[] | undefined): T[] =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

// A Friday in the site's zone (Europe/Vienna, UTC+1); the next Monday is a closed holiday.
const fixtureClock = new Date('2026-12-11T09:00:00.000Z');
const NOW = fixtureClock;
const FRIDAY = '2026-12-11';
const MONDAY = '2026-12-14';
const TUESDAY = '2026-12-15';
const at = (isoDate: string, hhmmUtc: string) =>
  new Date(`${isoDate}T${hhmmUtc}:00.000Z`);

type Scanner = SeededScanner & { userId: string };

/** AUT-2441/AUT-2443: daily tyre hotel picking lists (`DepotOrder`) as SOAP summaries and details, and the single check-out per scan. */
describe('autoscan tyre hotel picking lists (e2e, AUT-2441, AUT-2443)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let otherTenant: TestTenantResult | undefined;
  let siteId: string;
  let branchSiteId: string;
  let customerId: string;
  let vehicleId: string;
  let admin: Scanner;
  let mechanic: Scanner;
  let disabled: Scanner;
  const loc: Record<string, string> = {};
  let sequence = 0;

  const tp = () => createTenantAwarePrisma(prisma, tenant.tenantId);

  async function seedScanner(
    modules: string[],
    role: 'ADMIN' | 'TECH',
  ): Promise<Scanner> {
    const scanner = await seedScannerIntegration(prisma, tenant, { modules });
    for (const [storageCode, warehouse] of [
      ['TYRES', undefined],
      ['WH2', 'WH-2'],
    ] as const) {
      await mapScannerStorage(prisma, tenant, scanner, {
        storageCode,
        siteId,
        warehouseLocationId: warehouse ? loc[warehouse] : undefined,
      });
    }
    await mapScannerStorage(prisma, tenant, scanner, {
      storageCode: 'BRANCH',
      siteId: branchSiteId,
    });
    const userId = await linkScannerUser(prisma, tenant, scanner, {
      role,
      siteId,
    });
    return { ...scanner, userId };
  }

  const call = (
    scanner: Scanner,
    operation: string,
    fields: Record<string, string> = {},
    storage = 'TYRES',
  ) =>
    callSoapOperation(app, scanner, operation, {
      UserId: scanner.userId,
      StorageLocation: storage,
      ...fields,
    });

  const summaries = async (storage = 'TYRES', scanner = admin) => {
    const result = await call(
      scanner,
      'GetPickingListSummaries',
      { Type: 'DepotOrder' },
      storage,
    );
    expect(result['StatusCode']).toBe('0');
    return asList<Record<string, any>>(
      result['PickingListSummaries']?.PickingListSummary,
    );
  };
  const numbersOf = async (storage = 'TYRES') =>
    (await summaries(storage)).map((s) => s['Number']);
  const numberOf = (date: string, warehouse: string) =>
    `DO:${date}:${warehouse}`;
  const linesOf = (list: Record<string, any>) =>
    asList<Record<string, any>>(list['PickingLineItems']?.PickingLineItem);
  const initOf = async (number: string, storage = 'TYRES') => {
    const result = await call(
      admin,
      'InitPickingList',
      { Number: number },
      storage,
    );
    expect(result['StatusCode']).toBe('0');
    return result['PickingList'] as Record<string, any>;
  };

  /** A booked order with an explicit outgoing set in `rack`, as ACP's assignment stores it. */
  async function book(options: {
    day: string;
    hoursUtc?: string;
    rack?: string;
    bin?: string;
    status?: 'SCHEDULED' | 'INTAKE' | 'IN_PROGRESS' | 'CANCELLED';
    site?: string;
    plate?: string;
  }) {
    sequence += 1;
    const order = await tp().workshopOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: options.site ?? siteId,
        order_number: `PK-${randomUUID().slice(0, 8)}-${sequence}`,
        status: options.status ?? 'SCHEDULED',
        customer_id: customerId,
        vehicle_id: vehicleId,
        odometer: 1000,
        fuel_level: 50,
        scheduled_start_at: at(options.day, options.hoursUtc ?? '09:00'),
      },
    });
    const set = await tp().tyreSet.create({
      data: {
        number: testTyreSetNumber(),
        tenant_id: tenant.tenantId,
        customer_id: customerId,
        vehicle_id: vehicleId,
        site_id: options.site ?? siteId,
        location_id: loc[options.rack ?? 'RACK-A'],
        bin_label: options.bin ?? 'B1',
        label: `Winter set ${sequence}`,
        season: 'WINTER',
        status: 'IN_STORAGE',
      },
    });
    const assignment = await tp().tyreSetOutboundAssignment.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: options.site ?? siteId,
        vehicle_id: vehicleId,
        tyre_set_id: set.id,
        workshop_order_id: order.id,
        assigned_by_user_id: admin.userId,
        assigned_at: at('2026-12-01', '08:00'),
      },
    });
    return { order, set, assignment };
  }

  /** The order-linked checkout the scanner pick (AUT-2443) or ACP posts for the assigned set. */
  async function checkOut(booked: Awaited<ReturnType<typeof book>>) {
    await tp().tyreSetEvent.create({
      data: {
        tenant_id: tenant.tenantId,
        tyre_set_id: booked.set.id,
        event_type: 'CHECK_OUT',
        occurred_at: at(FRIDAY, '08:30'),
        workshop_order_id: booked.order.id,
        from_location_id: booked.set.location_id,
        bin_label: booked.set.bin_label,
      },
    });
    await tp().tyreSet.update({
      where: { id: booked.set.id },
      data: { status: 'ON_VEHICLE', location_id: null, bin_label: null },
    });
  }

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    app.get(TyreStorageClock).setOverride(NOW);
    tenant = await createTestTenant(prisma, 'autoscan-picking');
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    branchSiteId = (
      await tp().site.create({
        data: {
          tenant_id: tenant.tenantId,
          legal_entity_id: (
            await tp().legalEntity.findFirstOrThrow({
              where: { tenant_id: tenant.tenantId },
            })
          ).id,
          code: 'BRANCH',
          name: 'Branch site',
          is_active: true,
        },
      })
    ).id;
    // Monday to Friday open, the weekend closed, and a closed holiday on Monday.
    await tp().workshopOpeningHour.updateMany({
      where: { tenant_id: tenant.tenantId, site_id: siteId },
      data: { is_closed: false },
    });
    await tp().workshopOpeningHour.updateMany({
      where: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        weekday: { in: [6, 7] },
      },
      data: { is_closed: true },
    });
    await tp().workshopHoliday.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        name: 'Closed Monday',
        observed_on: new Date(`${MONDAY}T00:00:00.000Z`),
        is_closed: true,
      },
    });
    for (const [code, name, type, parent] of [
      ['WH-1', 'Tyre hotel 1', 'warehouse', undefined],
      ['RACK-A', 'Rack A', 'customer_storage', 'WH-1'],
      ['RACK-B', 'Rack B', 'customer_storage', 'WH-1'],
      ['WH-2', 'Tyre hotel 2', 'warehouse', undefined],
      ['RACK-C', 'Rack C', 'customer_storage', 'WH-2'],
      ['WH-3', 'Tyre hotel 3', 'warehouse', undefined],
      ['RACK-D', 'Rack D', 'customer_storage', 'WH-3'],
    ] as const) {
      loc[code] = (
        await tp().storageLocation.create({
          data: {
            tenant_id: tenant.tenantId,
            site_id: siteId,
            code,
            name,
            type,
            parent_id: parent ? loc[parent] : null,
          },
        })
      ).id;
    }
    customerId = (
      await tp().customer.create({
        data: {
          tenant_id: tenant.tenantId,
          first_name: 'Pilot',
          last_name: 'Customer',
          type: 'PRIVATE',
        },
      })
    ).id;
    vehicleId = (
      await tp().vehicle.create({
        data: {
          tenant_id: tenant.tenantId,
          customer_id: customerId,
          make: 'VW',
          model: 'Golf',
          year: 2020,
          plate: 'W-PICK-1',
          inventory_role: 'CUSTOMER',
        },
      })
    ).id;
    admin = await seedScanner(['DEPOT_ORDER'], 'ADMIN');
    mechanic = await seedScanner(['DEPOT_ORDER'], 'TECH');
    disabled = await seedScanner(['ARTICLE_STORAGE_INFO'], 'ADMIN');
  });

  afterAll(async () => {
    app.get(TyreStorageClock).setOverride(null);
    if (otherTenant) {
      await cleanupTestTenantGraph(prisma, otherTenant.tenantId);
    }
    await cleanupTestTenantGraph(prisma, tenant.tenantId);
    await teardownTestApp(app, prisma);
  });

  it('1: an enabled category without bookings answers an empty collection and echoes the type', async () => {
    const result = await call(admin, 'GetPickingListSummaries', {
      Type: 'DepotOrder',
    });

    expect(result['StatusCode']).toBe('0');
    expect(result['Type']).toBe('DepotOrder');
    expect(result['DescriptiveType']).toBe('Greiferschein Reifenhotel');
    expect(asList(result['PickingListSummaries']?.PickingListSummary)).toEqual(
      [],
    );
    expect(result['PickingListSummaries']).toBeDefined();
    const detail = await call(admin, 'GetPickingLists', {});
    expect(detail['StatusCode']).toBe('0');
    expect(asList(detail['PickingLists']?.PickingList)).toEqual([]);
  });

  it('2: Friday with a closed Monday shows separate lists for today and Tuesday, per warehouse', async () => {
    const today = await book({
      day: FRIDAY,
      hoursUtc: '13:00',
      rack: 'RACK-A',
    });
    const later = await book({
      day: FRIDAY,
      hoursUtc: '07:00',
      rack: 'RACK-A',
    });
    const second = await book({ day: FRIDAY, rack: 'RACK-C' });
    const tuesday = await book({ day: TUESDAY, rack: 'RACK-B', bin: 'B7' });
    // Monday is closed, Wednesday is not yet offered.
    await book({ day: MONDAY });
    await book({ day: '2026-12-16' });

    const rows = await summaries();
    const wanted = [
      numberOf(FRIDAY, 'WH-1'),
      numberOf(FRIDAY, 'WH-2'),
      numberOf(TUESDAY, 'WH-1'),
    ];
    expect(rows.map((r) => r['Number'])).toEqual(wanted);
    expect(rows[0]).toMatchObject({
      Name: 'Tyre hotel 1',
      CutOffDate: FRIDAY,
      ActualQuantity: '0.000',
      TargetQuantity: '2.000',
      Unit: 'Satz',
    });
    expect(rows[0]['DescriptiveNumber']).toContain('Heute');
    expect(rows[2]['DescriptiveNumber']).toContain('Nächster Arbeitstag');

    const list = await initOf(numberOf(FRIDAY, 'WH-1'));
    expect(list['Id']).toBe(numberOf(FRIDAY, 'WH-1'));
    expect(list['EnablePickAll']).toBe('false');
    const lines = linesOf(list);
    // Same rack and bin: ordered by appointment time (08:00 before 14:00 Vienna).
    expect(lines.map((l) => l['Id'])).toEqual([
      later.assignment.id,
      today.assignment.id,
    ]);
    expect(lines[0]).toMatchObject({
      Number: later.set.number,
      TargetQuantity: '1.000',
      ActualQuantity: '0.000',
      IsPickingFinished: 'false',
      ReferenceNumber: later.order.order_number,
      AdditionalInfo: `W-PICK-1 · ${later.order.order_number} · 08:00`,
      Article: { Number: later.set.number },
      StoragesToPickFrom: {
        LineItemStorageInfo: { Code: 'RACK-A', DescriptiveCode: 'RACK-A / B1' },
      },
    });
    expect(
      asList<Record<string, any>>(lines[0]['Article'].Codes.Code).map(
        (c) => c['Value'],
      ),
    ).toContain(later.set.number);
    expect(
      linesOf(await initOf(numberOf(FRIDAY, 'WH-2'))).map((l) => l['Id']),
    ).toEqual([second.assignment.id]);
    expect(
      linesOf(await initOf(numberOf(TUESDAY, 'WH-1'))).map((l) => l['Id']),
    ).toEqual([tuesday.assignment.id]);
    expect(
      linesOf(await initOf(numberOf(TUESDAY, 'WH-1')))[0]['StoragesToPickFrom']
        .LineItemStorageInfo.DescriptiveCode,
    ).toBe('RACK-B / B7');
  });

  it('3: a rescheduled or cancelled order leaves the list on the next refresh', async () => {
    const moved = await book({ day: FRIDAY, rack: 'RACK-B', bin: 'M1' });
    const cancelled = await book({ day: FRIDAY, rack: 'RACK-B', bin: 'M2' });
    const idsOf = async () =>
      linesOf(await initOf(numberOf(FRIDAY, 'WH-1'))).map((l) => l['Id']);
    expect(await idsOf()).toEqual(
      expect.arrayContaining([moved.assignment.id, cancelled.assignment.id]),
    );

    await tp().workshopOrder.update({
      where: { id: moved.order.id },
      data: { scheduled_start_at: at(TUESDAY, '09:00') },
    });
    await tp().workshopOrder.update({
      where: { id: cancelled.order.id },
      data: { status: 'CANCELLED' },
    });

    const friday = await idsOf();
    expect(friday).not.toContain(moved.assignment.id);
    expect(friday).not.toContain(cancelled.assignment.id);
    expect(
      linesOf(await initOf(numberOf(TUESDAY, 'WH-1'))).map((l) => l['Id']),
    ).toContain(moved.assignment.id);
  });

  it('4: only an explicit, unambiguous assignment is a line', async () => {
    const first = await book({ day: FRIDAY, rack: 'RACK-B', bin: 'A1' });
    const rival = await book({ day: FRIDAY, rack: 'RACK-B', bin: 'A2' });
    // A season match without assignment and a general appointment never show.
    const season = await book({ day: FRIDAY, rack: 'RACK-B', bin: 'A3' });
    await tp().tyreSetOutboundAssignment.update({
      where: { id: season.assignment.id },
      data: { released_at: NOW },
    });
    // The same set claimed by a second live order: neither is offered.
    const competing = await book({ day: FRIDAY, rack: 'RACK-B', bin: 'A4' });
    await tp().tyreSetOutboundAssignment.update({
      where: { id: competing.assignment.id },
      data: { released_at: NOW },
    });
    await tp().tyreSetOutboundAssignment.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        vehicle_id: vehicleId,
        tyre_set_id: first.set.id,
        workshop_order_id: competing.order.id,
        assigned_by_user_id: admin.userId,
        assigned_at: at('2026-12-02', '08:00'),
      },
    });

    const ids = linesOf(await initOf(numberOf(FRIDAY, 'WH-1'))).map(
      (l) => l['Id'],
    );
    expect(ids).not.toContain(first.assignment.id);
    expect(ids).not.toContain(competing.assignment.id);
    expect(ids).not.toContain(season.assignment.id);
    // The rival's assignment of its own set stays pickable.
    expect(ids).toContain(rival.assignment.id);
  });

  it('5: progress follows the order-linked checkout; a fully picked list leaves the summary but reopens by number', async () => {
    const a = await book({ day: FRIDAY, rack: 'RACK-D', bin: 'P1' });
    const b = await book({ day: FRIDAY, rack: 'RACK-D', bin: 'P2' });
    const number = numberOf(FRIDAY, 'WH-3');
    const rowOf = async () =>
      (await summaries()).find((s) => s['Number'] === number);
    const before = await rowOf();
    expect(before).toMatchObject({
      ActualQuantity: '0.000',
      TargetQuantity: '2.000',
    });

    await checkOut(a);
    const partly = await rowOf();
    expect(partly).toMatchObject({
      ActualQuantity: (Number(before?.['ActualQuantity']) + 1).toFixed(3),
      TargetQuantity: before?.['TargetQuantity'],
    });
    const done = linesOf(await initOf(number)).find(
      (l) => l['Id'] === a.assignment.id,
    );
    expect(done).toMatchObject({
      ActualQuantity: '1.000',
      TargetQuantity: '1.000',
      IsPickingFinished: 'true',
      StoragesToPickFrom: '',
    });
    expect(done?.['PickingRecords'].PickingRecord.Quantity).toBe('1.000');
    // The set left its rack; the line keeps the recorded source.
    expect(done?.['Storage']).toBeUndefined();
    expect(done?.['Article'].ActualStorages.LineItemStorageInfo.Code).toBe(
      'RACK-D',
    );

    // A checkout of the same set for another order does not count.
    const otherOrder = await book({ day: TUESDAY, rack: 'RACK-D' });
    await tp().tyreSetEvent.create({
      data: {
        tenant_id: tenant.tenantId,
        tyre_set_id: b.set.id,
        event_type: 'CHECK_OUT',
        occurred_at: at(FRIDAY, '08:45'),
        workshop_order_id: otherOrder.order.id,
        from_location_id: loc['RACK-D'],
      },
    });
    expect(
      linesOf(await initOf(number)).find((l) => l['Id'] === b.assignment.id)?.[
        'IsPickingFinished'
      ],
    ).toBe('false');

    await checkOut(b);
    expect(await numbersOf()).not.toContain(number);
    const reopened = await call(admin, 'GetPickingLists', { Filter: number });
    const list = asList<Record<string, any>>(
      reopened['PickingLists']?.PickingList,
    );
    expect(list.map((l) => l['Number'])).toEqual([number]);
    expect(
      linesOf(list[0]).every((l) => l['IsPickingFinished'] === 'true'),
    ).toBe(true);
  });

  it('6: warehouse scope: a mapped warehouse sees only its lists and cannot open another', async () => {
    await book({ day: FRIDAY, rack: 'RACK-A', bin: 'S1' });
    await book({ day: FRIDAY, rack: 'RACK-C', bin: 'S2' });

    const mapped = await numbersOf('WH2');
    expect(mapped).toContain(numberOf(FRIDAY, 'WH-2'));
    expect(mapped.filter((n) => n.includes(':WH-1'))).toEqual([]);
    expect(await numbersOf()).toContain(numberOf(FRIDAY, 'WH-1'));
    const foreign = await call(
      admin,
      'InitPickingList',
      { Number: numberOf(FRIDAY, 'WH-1') },
      'WH2',
    );
    expect(foreign['StatusCode']).toBe('A40601');
    const filtered = await call(
      admin,
      'GetPickingLists',
      { Filter: numberOf(FRIDAY, 'WH-1') },
      'WH2',
    );
    expect(asList(filtered['PickingLists']?.PickingList)).toEqual([]);
  });

  it('7: site scope: another site has no lists and a non-member is refused', async () => {
    // Not a member of the branch site: refused. As a member, the main site's bookings do not leak into it.
    const refused = await call(admin, 'GetPickingListSummaries', {}, 'BRANCH');
    expect(refused['StatusCode']).toBe('A30906');
    await tp().siteMembership.create({
      data: {
        tenant_id: tenant.tenantId,
        user_id: (
          await tp().scannerUserLink.findFirstOrThrow({
            where: { scanner_user_id: admin.userId },
            select: { user_id: true },
          })
        ).user_id,
        site_id: branchSiteId,
      },
    });
    expect(await numbersOf('BRANCH')).toEqual([]);
    const crossSite = await call(
      admin,
      'InitPickingList',
      { Number: numberOf(FRIDAY, 'WH-1') },
      'BRANCH',
    );
    expect(crossSite['StatusCode']).toBe('A40601');
  });

  it('8: malformed, forged and out-of-window list numbers fail without opening anything', async () => {
    for (const number of [
      '',
      'garbage',
      'DO:2026-13-45:WH-1',
      'DO:2026-12-11',
      'W:2026-12-11:WH-1',
    ]) {
      const result = await call(admin, 'InitPickingList', { Number: number });
      expect([number, result['StatusCode']]).toEqual([number, 'A10601']);
      expect(result['PickingList']).toBeUndefined();
    }
    for (const number of [
      numberOf(FRIDAY, 'NO-SUCH'),
      numberOf(MONDAY, 'WH-1'),
      numberOf('2026-12-16', 'WH-1'),
      numberOf('2026-12-10', 'WH-1'),
    ]) {
      const result = await call(admin, 'InitPickingList', { Number: number });
      expect([number, result['StatusCode']]).toEqual([number, 'A40601']);
    }
  });

  it('9: other picking types are refused', async () => {
    const result = await call(admin, 'GetPickingListSummaries', {
      Type: 'Parts',
    });
    expect(result['StatusCode']).toBe('A10601');
  });

  it('10: role and module gates: tyre.set.read is required and DEPOT_ORDER must be enabled', async () => {
    for (const operation of [
      'GetPickingListSummaries',
      'GetPickingLists',
      'InitPickingList',
    ]) {
      const fields = { Number: numberOf(FRIDAY, 'WH-1') };
      expect([
        operation,
        (await call(mechanic, operation, fields))['StatusCode'],
      ]).toEqual([operation, expect.stringMatching(/^A3/)]);
      expect([
        operation,
        (await call(disabled, operation, fields))['StatusCode'],
      ]).toEqual([operation, 'A30903']);
    }
  });

  const pick = (
    booked: Awaited<ReturnType<typeof book>>,
    fields: Record<string, string> = {},
    scanner = admin,
    storage = 'TYRES',
  ) =>
    call(
      scanner,
      'PickLineItem',
      {
        PickingListId: numberOf(FRIDAY, 'WH-1'),
        PickingLineItemId: booked.assignment.id,
        Number: booked.set.number,
        PickedQuantity: '1',
        FinishPicking: 'false',
        ...fields,
      },
      storage,
    );
  /** The linked ACP user's id as the tyre event records it. */
  const linkedFirebaseUid = async (scanner: Scanner) => {
    const link = await tp().scannerUserLink.findFirstOrThrow({
      where: { scanner_user_id: scanner.userId },
      select: { user_id: true },
    });
    const user = await prisma.user.findFirstOrThrow({
      where: { id: link.user_id },
      select: { firebaseUid: true },
    });
    return user.firebaseUid;
  };
  const checkOutsOf = (booked: Awaited<ReturnType<typeof book>>) =>
    tp().tyreSetEvent.findMany({
      where: { tyre_set_id: booked.set.id, event_type: 'CHECK_OUT' },
    });

  /** Parts stock, reservations, order lines and invoices: a scan must leave all of them untouched. */
  const bookingsOf = async () => ({
    stockTransactions: await tp().inventoryTransaction.count(),
    stockOnHand: (await tp().inventoryStock.findMany()).map(
      (row) =>
        `${row.id}:${row.quantity_on_hand.toString()}:${row.quantity_reserved.toString()}`,
    ),
    reservations: await tp().partsReservation.count(),
    orderLines: await tp().workshopTaskLineItem.count(),
    invoices: await tp().invoice.count(),
    invoiceItems: await tp().invoiceItem.count(),
  });

  it('12: the scan of the assigned label checks the set out once and returns the line as 1/1', async () => {
    const booked = await book({ day: FRIDAY, rack: 'RACK-A', bin: 'B9' });
    const before = await bookingsOf();

    const result = await pick(booked);

    expect(result['StatusCode']).toBe('0');
    const line = result['PickingLineItem'] as Record<string, any>;
    expect(line['Id']).toBe(booked.assignment.id);
    expect(line['ActualQuantity']).toBe('1.000');
    expect(line['TargetQuantity']).toBe('1.000');
    expect(line['IsPickingFinished']).toBe('true');
    // The checkout is the linked user's, names the order and keeps the original rack and bin.
    const events = await checkOutsOf(booked);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      workshop_order_id: booked.order.id,
      from_location_id: loc['RACK-A'],
      bin_label: 'B9',
      created_by_user_id: await linkedFirebaseUid(admin),
    });
    // No parts-stock, order-line or invoice event comes with the tyre checkout.
    expect(await bookingsOf()).toEqual(before);
    const stored = await tp().tyreSet.findFirstOrThrow({
      where: { id: booked.set.id },
    });
    expect(stored.status).not.toBe('IN_STORAGE');
    // The refreshed list still shows the line as picked, from its original rack.
    const refreshed = linesOf(await initOf(numberOf(FRIDAY, 'WH-1'))).find(
      (l) => l['Id'] === booked.assignment.id,
    ) as Record<string, any>;
    expect(refreshed['ActualQuantity']).toBe('1.000');
    expect(JSON.stringify(refreshed)).toContain('RACK-A');
  });

  it('13: parallel scans and a retry after a timeout create at most one checkout', async () => {
    const booked = await book({ day: FRIDAY, rack: 'RACK-A' });

    const results = await Promise.all([
      pick(booked),
      pick(booked),
      pick(booked),
    ]);
    const retry = await pick(booked);

    for (const result of [...results, retry]) {
      expect(result['StatusCode']).toBe('0');
      expect(result['PickingLineItem']['ActualQuantity']).toBe('1.000');
    }
    expect(await checkOutsOf(booked)).toHaveLength(1);
  });

  it('14: a forged list, line, set number or quantity books nothing', async () => {
    const booked = await book({ day: FRIDAY, rack: 'RACK-A' });
    const other = await book({ day: FRIDAY, rack: 'RACK-A' });

    const wrongLine = await pick(booked, { PickingLineItemId: randomUUID() });
    const wrongSet = await pick(booked, { Number: other.set.number });
    const otherDay = await pick(booked, {
      PickingListId: numberOf(TUESDAY, 'WH-1'),
    });
    const otherWarehouse = await pick(booked, {
      PickingListId: numberOf(FRIDAY, 'WH-2'),
    });
    const disagreeing = await pick(booked, {
      PickingListNumber: numberOf(FRIDAY, 'WH-2'),
    });
    const noLine = await pick(booked, { PickingLineItemId: '' });
    const two = await pick(booked, { PickedQuantity: '2' });
    const zero = await pick(booked, { PickedQuantity: '0' });

    expect(
      [wrongLine, wrongSet, otherDay, otherWarehouse].map(
        (r) => r['StatusCode'],
      ),
    ).toEqual(['A20604', 'A20604', 'A20604', 'A20604']);
    expect([disagreeing, two, zero].map((r) => r['StatusCode'])).toEqual([
      'A10604',
      'A10604',
      'A10604',
    ]);
    expect(noLine['StatusCode']).toBe('A10601');
    expect(await checkOutsOf(booked)).toHaveLength(0);
    expect(await checkOutsOf(other)).toHaveLength(0);
  });

  it('15: a stale assignment, a moved set and a competing ACP checkout book nothing', async () => {
    const cancelled = await book({ day: FRIDAY, rack: 'RACK-A' });
    await tp().workshopOrder.update({
      where: { id: cancelled.order.id },
      data: { status: 'CANCELLED' },
    });
    const released = await book({ day: FRIDAY, rack: 'RACK-A' });
    await tp().tyreSetOutboundAssignment.update({
      where: { id: released.assignment.id },
      data: { released_at: NOW, released_by_user_id: admin.userId },
    });
    const moved = await book({ day: FRIDAY, rack: 'RACK-A' });
    await tp().tyreSet.update({
      where: { id: moved.set.id },
      data: { location_id: loc['RACK-C'] },
    });
    const taken = await book({ day: FRIDAY, rack: 'RACK-A' });
    await tp().tyreSet.update({
      where: { id: taken.set.id },
      data: { status: 'ON_VEHICLE', location_id: null, bin_label: null },
    });

    for (const booked of [cancelled, released, moved, taken]) {
      expect((await pick(booked))['StatusCode']).toBe('A20604');
      expect(await checkOutsOf(booked)).toHaveLength(0);
    }
  });

  it('16: an ACP checkout of the order wins; the scan then replays it without a second event', async () => {
    const booked = await book({ day: FRIDAY, rack: 'RACK-A' });
    await checkOut(booked);

    const result = await pick(booked);

    expect(result['StatusCode']).toBe('0');
    expect(result['PickingLineItem']['ActualQuantity']).toBe('1.000');
    expect(await checkOutsOf(booked)).toHaveLength(1);
  });

  it('17: a truly concurrent ACP checkout and scan leave exactly one order-linked checkout', async () => {
    const booked = await book({ day: FRIDAY, rack: 'RACK-A' });

    await Promise.all([
      request(app.getHttpServer())
        .post(`/api/tyre-sets/${booked.set.id}/check-out`)
        .set(
          'Authorization',
          `Bearer ${createTestAuthToken(app.get(AuthService), tenant)}`,
        )
        .send({ workshopOrderId: booked.order.id }),
      pick(booked),
    ]);

    expect(await checkOutsOf(booked)).toHaveLength(1);
    const after = await pick(booked);
    expect(after['StatusCode']).toBe('0');
    expect(after['PickingLineItem']['ActualQuantity']).toBe('1.000');
  });

  it('18: without tyre.set.check_out, outside the warehouse scope or in another site nothing is booked', async () => {
    const booked = await book({ day: FRIDAY, rack: 'RACK-A' });

    const asMechanic = await pick(booked, {}, mechanic);
    const otherScope = await pick(booked, {}, admin, 'WH2');
    const otherSite = await pick(booked, {}, admin, 'BRANCH');

    expect(asMechanic['StatusCode']).toMatch(/^A3/);
    expect(otherScope['StatusCode']).toBe('A40601');
    expect(otherSite['StatusCode']).toBe('A40601');
    expect(await checkOutsOf(booked)).toHaveLength(0);
  });

  it('19: FinishPickingList acknowledges, books nothing and leaves open lines available', async () => {
    const booked = await book({ day: FRIDAY, rack: 'RACK-A' });
    const number = numberOf(FRIDAY, 'WH-1');

    const done = await call(admin, 'FinishPickingList', { Id: number });
    const unknown = await call(admin, 'FinishPickingList', {
      Id: numberOf('2030-01-01', 'WH-1'),
    });
    const denied = await call(mechanic, 'FinishPickingList', { Id: number });

    expect(done['StatusCode']).toBe('0');
    expect(unknown['StatusCode']).toBe('A40601');
    expect(denied['StatusCode']).toMatch(/^A3/);
    expect(await checkOutsOf(booked)).toHaveLength(0);
    const open = linesOf(await initOf(number)).find(
      (l) => l['Id'] === booked.assignment.id,
    ) as Record<string, any>;
    expect(open['IsPickingFinished']).toBe('false');
  });

  it("20: tenant scope: another tenant's assigned sets never appear and its list number opens nothing", async () => {
    const mine = await book({ day: FRIDAY, rack: 'RACK-A' });

    // A second tenant with the same warehouse code and a booking on the same day.
    const other = await createTestTenant(prisma, 'autoscan-picking-other');
    otherTenant = other;
    const otp = createTenantAwarePrisma(prisma, other.tenantId);
    const otherSiteId = await resolveTestMainSiteId(prisma, other.tenantId);
    await otp.workshopOpeningHour.updateMany({
      where: { tenant_id: other.tenantId, site_id: otherSiteId },
      data: { is_closed: false },
    });
    const warehouse = await otp.storageLocation.create({
      data: {
        tenant_id: other.tenantId,
        site_id: otherSiteId,
        code: 'WH-1',
        name: 'Other tyre hotel',
        type: 'warehouse',
      },
    });
    const rack = await otp.storageLocation.create({
      data: {
        tenant_id: other.tenantId,
        site_id: otherSiteId,
        code: 'RACK-A',
        name: 'Other rack',
        type: 'customer_storage',
        parent_id: warehouse.id,
      },
    });
    const otherCustomer = await otp.customer.create({
      data: {
        tenant_id: other.tenantId,
        first_name: 'Other',
        last_name: 'Customer',
        type: 'PRIVATE',
      },
    });
    const otherVehicle = await otp.vehicle.create({
      data: {
        tenant_id: other.tenantId,
        customer_id: otherCustomer.id,
        make: 'VW',
        model: 'Polo',
        year: 2021,
        plate: 'W-OTHER-1',
        inventory_role: 'CUSTOMER',
      },
    });
    const otherScanner = await seedScannerIntegration(prisma, other, {
      modules: ['DEPOT_ORDER'],
    });
    await mapScannerStorage(prisma, other, otherScanner, {
      storageCode: 'TYRES',
      siteId: otherSiteId,
    });
    const otherUserId = await linkScannerUser(prisma, other, otherScanner, {
      role: 'ADMIN',
      siteId: otherSiteId,
    });
    const otherOrder = await otp.workshopOrder.create({
      data: {
        tenant_id: other.tenantId,
        site_id: otherSiteId,
        order_number: `PK-OTHER-${randomUUID().slice(0, 8)}`,
        status: 'SCHEDULED',
        customer_id: otherCustomer.id,
        vehicle_id: otherVehicle.id,
        odometer: 1000,
        fuel_level: 50,
        scheduled_start_at: at(FRIDAY, '09:00'),
      },
    });
    const otherSet = await otp.tyreSet.create({
      data: {
        number: testTyreSetNumber(),
        tenant_id: other.tenantId,
        customer_id: otherCustomer.id,
        vehicle_id: otherVehicle.id,
        site_id: otherSiteId,
        location_id: rack.id,
        bin_label: 'B1',
        label: 'Other winter set',
        season: 'WINTER',
        status: 'IN_STORAGE',
      },
    });
    const otherAssignment = await otp.tyreSetOutboundAssignment.create({
      data: {
        tenant_id: other.tenantId,
        site_id: otherSiteId,
        vehicle_id: otherVehicle.id,
        tyre_set_id: otherSet.id,
        workshop_order_id: otherOrder.id,
        assigned_by_user_id: otherUserId,
        assigned_at: at('2026-12-01', '08:00'),
      },
    });

    const number = numberOf(FRIDAY, 'WH-1');
    const ownIds = linesOf(await initOf(number)).map((l) => l['Id']);
    expect(ownIds).toContain(mine.assignment.id);
    expect(ownIds).not.toContain(otherAssignment.id);
    const detail = await call(admin, 'GetPickingLists', {});
    expect(
      asList<Record<string, any>>(detail['PickingLists']?.PickingList)
        .flatMap(linesOf)
        .map((l) => l['Id']),
    ).not.toContain(otherAssignment.id);

    // The other tenant's scanner sees only its own line under the same list number.
    const asOther = { ...otherScanner, userId: otherUserId };
    const otherRows = await summaries('TYRES', asOther);
    expect(otherRows.map((s) => s['Number'])).toEqual([number]);
    expect(otherRows[0]['TargetQuantity']).toBe('1.000');
    const opened = await call(asOther, 'InitPickingList', { Number: number });
    expect(opened['StatusCode']).toBe('0');
    expect(linesOf(opened['PickingList']).map((l) => l['Id'])).toEqual([
      otherAssignment.id,
    ]);
  });
});
