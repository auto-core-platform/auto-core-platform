import {
  LocationType,
  PartsReservationStatus,
  Prisma,
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
} from '@prisma/client';
import type { CancelWorkshopOrderDto } from './dto/cancel-workshop-order.dto.js';
import {
  executeCancelWorkshopOrder,
  executeGetCancelPreview,
} from './workshop-order-cancel.helpers.js';

type FakeReservation = Record<string, unknown>;

/** Applies the parts of the reservation filters that tell issued, staged and active slices apart. */
function matchesWhere(
  row: FakeReservation,
  where: Prisma.PartsReservationWhereInput,
): boolean {
  if (where.quantity_consumed && !(Number(row.quantity_consumed ?? 0) > 0)) {
    return false;
  }
  if (where.quantity_staged && !(Number(row.quantity_staged ?? 0) > 0)) {
    return false;
  }
  if (!where.status || !row.status) return true;
  const allowed =
    typeof where.status === 'string' ? [where.status] : where.status.in;
  return !allowed || (allowed as unknown[]).includes(row.status);
}

function createServices(overrides?: {
  order?: Record<string, unknown> | null;
  reservations?: Array<Record<string, unknown>>;
  issueRows?: Array<Record<string, unknown>>;
  importedSlice?: Record<string, unknown>;
  bins?: Array<{ id: string; code: string; name: string }>;
  defaultBinId?: string | null;
}) {
  const bins = new Map(
    (
      overrides?.bins ?? [
        { id: 'bin-a1', code: 'A-01', name: 'Regal A, Fach 01' },
      ]
    ).map((b) => [b.id, b]),
  );
  const findReservations = ({
    where,
  }: {
    where: Prisma.PartsReservationWhereInput;
  }) =>
    Promise.resolve(
      (overrides?.reservations ?? []).filter((row) => matchesWhere(row, where)),
    );
  const issueRecords = {
    inventoryTransaction: {
      findMany: jest.fn().mockResolvedValue(overrides?.issueRows ?? []),
    },
    externalIdMapping: {
      findFirst: jest
        .fn()
        .mockResolvedValue(overrides?.importedSlice ? { id: 'map-1' } : null),
    },
  };
  const findImportedSlice = jest
    .fn()
    .mockResolvedValue(overrides?.importedSlice ?? null);
  const tx = {
    ...issueRecords,
    auditLog: { create: jest.fn().mockResolvedValue({}) },
    workshopOrder: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findFirstOrThrow: jest.fn().mockResolvedValue({
        id: 'wo-1',
        status: WorkshopOrderStatus.CANCELLED,
        tasks: [],
      }),
    },
    workshopTask: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
    },
    laborEntry: { findFirst: jest.fn().mockResolvedValue(null) },
    invoice: { findFirst: jest.fn().mockResolvedValue(null) },
    loanerBooking: { findFirst: jest.fn().mockResolvedValue(null) },
    vehicleNotice: { findMany: jest.fn().mockResolvedValue([]) },
    workshopEstimateVersion: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    partsReservation: {
      findFirst: findImportedSlice,
      findMany: jest.fn(findReservations),
      count: jest
        .fn()
        .mockResolvedValue(
          (overrides?.reservations ?? []).filter(
            (r) => Number(r.quantity_staged) > 0,
          ).length,
        ),
    },
    storageLocation: {
      findFirst: jest.fn().mockImplementation(({ where }) => {
        const bin = bins.get(where.id);
        return Promise.resolve(bin ?? null);
      }),
    },
  };

  const prisma = {
    workshopOrder: {
      findFirst: jest.fn().mockResolvedValue(
        overrides?.order === undefined
          ? {
              status: WorkshopOrderStatus.INTAKE,
              site_id: 'site-1',
              purpose: WorkshopOrderPurpose.CUSTOMER_REPAIR,
              staging_location_id: 'tote-1',
            }
          : overrides.order,
      ),
    },
    ...issueRecords,
    partsReservation: {
      findFirst: findImportedSlice,
      findMany: jest.fn(findReservations),
    },
    storageLocation: tx.storageLocation,
    workshopBookingRequest: { findFirst: jest.fn().mockResolvedValue(null) },
    workshopEstimateVersion: tx.workshopEstimateVersion,
    laborEntry: {
      findMany: jest.fn().mockResolvedValue([
        {
          workshop_task_id: 'task-1',
          // AUT-4961: whole minutes, so the seconds of the start do not count.
          started_at: new Date(45_000),
          ended_at: new Date(90 * 60_000),
        },
      ]),
    },
    workshopTaskLineItem: {
      findFirst: jest.fn().mockResolvedValue({ unit_price: 90 }),
    },
    $transaction: jest.fn((cb: (client: typeof tx) => unknown) => cb(tx)),
  };

  const releaseReservation = jest.fn().mockResolvedValue(undefined);
  const recordTransactions = jest.fn().mockResolvedValue([]);
  const services = {
    prisma,
    tenantContext: {
      getTenantId: jest.fn().mockResolvedValue('tenant-1'),
      getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'ADMIN' }),
    },
    siteContext: {
      getSiteId: jest.fn().mockResolvedValue('site-1'),
      listAuthorizedSiteIds: jest.fn().mockResolvedValue(['site-1']),
    },
    scheduleService: {},
    partsRequisitionService: { releaseReservation },
    domainEventStore: { appendInTx: jest.fn().mockResolvedValue(undefined) },
    requestContext: {},
    ledger: { recordTransactions },
    valuation: { resolveLastEk: jest.fn() },
    defaultLocations: {
      resolveWarehouseRootId: jest.fn().mockResolvedValue('wh-1'),
      lookup: jest.fn().mockResolvedValue(overrides?.defaultBinId ?? null),
    },
  };

  return {
    services: services as never,
    tx,
    releaseReservation,
    recordTransactions,
  };
}

describe('workshop-order-cancel.helpers (AUT-3124)', () => {
  it('previews staged parts with their active origin bin', async () => {
    const { services } = createServices({
      order: { site_id: 'site-1' },
      reservations: [
        {
          id: 'res-1',
          quantity: 2,
          quantity_staged: 2,
          location_id: 'bin-a1',
          workshop_task_line_item: {
            id: 'line-1',
            item_no: '0 986 494 123',
            description: 'Bremsbelagsatz',
            catalog_item_id: 'cat-1',
            catalog_item: { unit: 'pcs' },
          },
        },
      ],
      bins: [{ id: 'bin-a1', code: 'A-01', name: 'Regal A, Fach 01' }],
    });

    const preview = await executeGetCancelPreview(services, 'wo-1');

    expect(preview).toMatchObject({
      trackedMinutes: 90,
      suggestedHourlyRate: 90,
    });
    expect(preview.stagedParts).toEqual([
      {
        reservationId: 'res-1',
        lineItemId: 'line-1',
        itemNo: '0 986 494 123',
        description: 'Bremsbelagsatz',
        quantity: 2,
        unit: 'pcs',
        originLocation: {
          id: 'bin-a1',
          code: 'A-01',
          name: 'Regal A, Fach 01',
        },
        defaultLocation: null,
        resolvedLocation: {
          id: 'bin-a1',
          code: 'A-01',
          name: 'Regal A, Fach 01',
        },
        resolutionSource: 'origin',
      },
    ]);
  });

  it('falls back to the item default bin in preview when the origin bin is inactive or missing', async () => {
    const { services } = createServices({
      order: { site_id: 'site-1' },
      reservations: [
        {
          id: 'res-1',
          quantity: 1,
          quantity_staged: 1,
          location_id: 'bin-inactive',
          workshop_task_line_item: {
            id: 'line-1',
            item_no: 'ART-2',
            description: 'Ölfilter',
            catalog_item_id: 'cat-2',
            catalog_item: { unit: 'pcs' },
          },
        },
      ],
      bins: [{ id: 'bin-def', code: 'DEF-01', name: 'Standardfach 01' }],
      defaultBinId: 'bin-def',
    });

    const preview = await executeGetCancelPreview(services, 'wo-1');

    expect(preview.stagedParts[0]).toMatchObject({
      originLocation: null,
      defaultLocation: {
        id: 'bin-def',
        code: 'DEF-01',
        name: 'Standardfach 01',
      },
      resolvedLocation: {
        id: 'bin-def',
        code: 'DEF-01',
        name: 'Standardfach 01',
      },
      resolutionSource: 'default',
    });
  });

  it('cancels an order with staged parts by returning each reservation to its origin bin and clearing the tote', async () => {
    const { services, tx, releaseReservation } = createServices({
      reservations: [
        {
          id: 'res-1',
          quantity: 2,
          quantity_staged: 2,
          location_id: 'bin-a1',
          workshop_task_line_item: { catalog_item_id: 'cat-1' },
        },
      ],
      bins: [{ id: 'bin-a1', code: 'A-01', name: 'Regal A, Fach 01' }],
    });

    await executeCancelWorkshopOrder(services, 'wo-1');

    expect(releaseReservation).toHaveBeenCalledWith(
      'res-1',
      { returnLocationId: 'bin-a1' },
      tx,
    );
    expect(tx.storageLocation.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'bin-a1',
        tenant_id: 'tenant-1',
        site_id: 'site-1',
        deletedAt: null,
        is_active: true,
        type: LocationType.bin,
        site: { is_active: true },
      },
      select: { id: true, code: true, name: true },
    });
    // AUT-4079: the box is physically still full, so the order keeps its tote until the desk confirms.
    expect(tx.workshopOrder.updateMany).not.toHaveBeenCalledWith(
      expect.objectContaining({ data: { staging_location_id: null } }),
    );
  });

  it('frees the tote on cancel when nothing was staged (AUT-4079)', async () => {
    const { services, tx } = createServices({ reservations: [] });

    await executeCancelWorkshopOrder(services, 'wo-1');

    expect(tx.workshopOrder.updateMany).toHaveBeenCalledWith({
      where: { id: 'wo-1', tenant_id: 'tenant-1', site_id: 'site-1' },
      data: { staging_location_id: null },
    });
  });

  it('uses explicit per-reservation return bin override when provided on cancel', async () => {
    const { services, tx, releaseReservation } = createServices({
      reservations: [
        {
          id: 'res-1',
          quantity: 2,
          quantity_staged: 2,
          location_id: 'bin-a1',
          workshop_task_line_item: { catalog_item_id: 'cat-1' },
        },
      ],
    });

    await executeCancelWorkshopOrder(services, 'wo-1', {
      returnLocations: [{ reservationId: 'res-1', locationId: 'bin-override' }],
    });

    expect(releaseReservation).toHaveBeenCalledWith(
      'res-1',
      { returnLocationId: 'bin-override' },
      tx,
    );
  });

  it('rejects cancelling staged parts with WORKSHOP_PARTS_RETURN_LOCATION_REQUIRED when neither origin nor default bin is active', async () => {
    const { services, releaseReservation } = createServices({
      reservations: [
        {
          id: 'res-1',
          quantity: 2,
          quantity_staged: 2,
          location_id: 'bin-inactive',
          workshop_task_line_item: { catalog_item_id: 'cat-1' },
        },
      ],
      bins: [],
      defaultBinId: null,
    });

    await expect(
      executeCancelWorkshopOrder(services, 'wo-1'),
    ).rejects.toMatchObject({
      response: { code: 'WORKSHOP_PARTS_RETURN_LOCATION_REQUIRED' },
    });
    expect(releaseReservation).not.toHaveBeenCalled();
  });

  it('releases non-staged reservations without a returnLocationId', async () => {
    const { services, tx, releaseReservation } = createServices({
      reservations: [
        {
          id: 'res-open',
          quantity: 0,
          quantity_staged: 0,
          location_id: 'bin-a1',
          status: PartsReservationStatus.OPEN,
          workshop_task_line_item: { catalog_item_id: 'cat-1' },
        },
      ],
    });

    await executeCancelWorkshopOrder(services, 'wo-1');

    expect(releaseReservation).toHaveBeenCalledWith('res-open', {}, tx);
  });
});

describe('cancellation ends sent estimate versions (AUT-3873)', () => {
  it('expires every sent version and cancels its signature requests', async () => {
    const { services, tx } = createServices();
    tx.workshopEstimateVersion.findMany.mockResolvedValue([{ id: 'ver-1' }]);
    const cancelWithdrawnInTx = jest.fn().mockResolvedValue(undefined);
    Object.assign(services, { estimateSignatures: { cancelWithdrawnInTx } });

    await executeCancelWorkshopOrder(services, 'wo-1');

    expect(tx.workshopEstimateVersion.updateMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', id: 'ver-1', status: 'SENT' },
      data: { status: 'EXPIRED' },
    });
    expect(cancelWithdrawnInTx).toHaveBeenCalledWith(tx, {
      tenantId: 'tenant-1',
      versionId: 'ver-1',
    });
  });

  it('refuses the cancellation when a version it saw as sent was approved meanwhile', async () => {
    const { services, tx } = createServices();
    tx.workshopEstimateVersion.findMany.mockResolvedValueOnce([
      { id: 'ver-1' },
    ]);
    tx.workshopEstimateVersion.findFirst.mockResolvedValue({ id: 'ver-1' });

    await expect(
      executeCancelWorkshopOrder(services, 'wo-1'),
    ).rejects.toMatchObject({
      status: 409,
    });
    expect(tx.workshopEstimateVersion.updateMany).not.toHaveBeenCalled();
  });
});

describe('cancel reason and what it releases (AUT-4028)', () => {
  const reserved = {
    id: 'res-1',
    status: PartsReservationStatus.OPEN,
    quantity: 2,
    quantity_consumed: 0,
    quantity_returned: 0,
    quantity_staged: 0,
    location_id: 'bin-a1',
    workshop_task_line_item: {
      id: 'line-1',
      workshop_task_id: 'task-1',
      catalog_item_id: 'cat-1',
      description: 'Bremsbelagsatz',
      quantity: 2,
      part_execution_status: 'PENDING_PICK',
      line_discount_value: null,
    },
  };

  it('stores reason, note and a snapshot of the released lines', async () => {
    const { services, tx } = createServices({ reservations: [reserved] });

    await executeCancelWorkshopOrder(services, 'wo-1', {
      reason: 'OTHER',
      note: '  Auto verkauft  ',
    });

    expect(tx.workshopOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: WorkshopOrderStatus.CANCELLED,
          cancel_reason: 'OTHER',
          cancel_note: 'Auto verkauft',
          cancelled_at: expect.any(Date),
        }),
      }),
    );
    expect(tx.workshopOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          cancel_snapshot: expect.objectContaining({
            status: WorkshopOrderStatus.INTAKE,
            lines: [
              expect.objectContaining({
                id: 'line-1',
                quantity: '2',
                reserved: '2',
              }),
            ],
          }),
        },
      }),
    );
  });

  it('keeps no way back for an internal cancellation without a reason', async () => {
    const { services, tx } = createServices({ reservations: [reserved] });

    await executeCancelWorkshopOrder(services, 'wo-1');

    expect(tx.workshopOrder.updateMany).not.toHaveBeenCalledWith(
      expect.objectContaining({
        data: { cancel_snapshot: expect.anything() },
      }),
    );
  });

  it('names the appointment, estimates and reserved parts in the preview', async () => {
    const { services, tx } = createServices({
      order: {
        status: WorkshopOrderStatus.SCHEDULED,
        site_id: 'site-1',
        scheduled_start_at: new Date('2030-01-08T08:00:00Z'),
        bay: { name: 'Lift 2' },
      },
      reservations: [
        { ...reserved, quantity_staged: 0 },
        { ...reserved, id: 'res-2', quantity: 1 },
      ],
    });
    tx.workshopEstimateVersion.findMany.mockResolvedValue([
      { version: 2, status: 'SENT' },
    ]);

    const preview = await executeGetCancelPreview(services, 'wo-1');

    expect(preview.appointment).toEqual({
      startAt: '2030-01-08T08:00:00.000Z',
      bayName: 'Lift 2',
    });
    expect(preview.estimates).toEqual([{ versionNumber: 2, status: 'SENT' }]);
    expect(preview.reservedParts).toEqual([
      {
        lineItemId: 'line-1',
        description: 'Bremsbelagsatz',
        quantity: 3,
        unit: null,
      },
    ]);
  });
});

describe('issued parts (AUT-4826)', () => {
  const slice = (id: string, overrides?: Record<string, unknown>) => ({
    id,
    status: PartsReservationStatus.FULFILLED,
    quantity: new Prisma.Decimal(2),
    quantity_consumed: new Prisma.Decimal(2),
    quantity_returned: new Prisma.Decimal(0),
    quantity_staged: new Prisma.Decimal(0),
    location_id: 'bin-a1',
    purchase_order_item_id: null,
    detached_at: null,
    requisition_line: null,
    workshop_task_line_item_id: `line-${id}`,
    workshop_task_line_item: {
      id: `line-${id}`,
      workshop_task_id: 'task-1',
      item_no: 'ZK-1',
      description: 'Zündkerze',
      catalog_item_id: 'cat-1',
      catalog_item: { unit: 'pcs' },
    },
    ...overrides,
  });
  const issueRow = (reservationId: string, quantity: number) => ({
    id: `row-${reservationId}`,
    parts_reservation_id: reservationId,
    item_id: 'cat-1',
    location_id: 'tote-1',
    quantity: new Prisma.Decimal(-quantity),
    cost_basis: new Prisma.Decimal(5),
  });

  it('previews every issued slice with its source, also one whose rest was released', async () => {
    const { services } = createServices({
      reservations: [
        slice('ledger', {
          status: PartsReservationStatus.CANCELLED,
          quantity: new Prisma.Decimal(3),
          quantity_consumed: new Prisma.Decimal(1),
        }),
        slice('imported', { location_id: null }),
        slice('missing'),
      ],
      issueRows: [issueRow('ledger', 1)],
      importedSlice: { id: 'imported' },
    });

    const preview = await executeGetCancelPreview(services, 'wo-1');

    expect(preview.stagedParts).toEqual([]);
    expect(preview.issuedParts).toEqual([
      expect.objectContaining({
        reservationId: 'ledger',
        quantity: 1,
        issueSource: 'LEDGER',
        resolvedLocation: expect.objectContaining({ id: 'bin-a1' }),
      }),
      expect.objectContaining({
        reservationId: 'imported',
        quantity: 2,
        issueSource: 'BEFORE_CUTOVER',
        resolutionSource: 'none',
      }),
      expect.objectContaining({
        reservationId: 'missing',
        issueSource: 'MISSING',
      }),
    ]);
  });

  it.each<[string, Partial<CancelWorkshopOrderDto> | undefined]>([
    ['no return at all', undefined],
    ['null instead of a list', { issuedReturns: null as never }],
    [
      'only a bin for staged parts',
      { returnLocations: [{ reservationId: 'res-1', locationId: 'bin-a1' }] },
    ],
    [
      'another quantity',
      {
        issuedReturns: [
          { reservationId: 'res-1', quantity: 1, locationId: 'bin-a1' },
        ],
      },
    ],
    [
      'a part that is not issued',
      {
        issuedReturns: [
          { reservationId: 'res-1', quantity: 2, locationId: 'bin-a1' },
          { reservationId: 'res-2', quantity: 2, locationId: 'bin-a1' },
        ],
      },
    ],
    [
      'staysIssued for a part issued here',
      {
        issuedReturns: [
          { reservationId: 'res-1', quantity: 2, staysIssued: true },
        ],
      },
    ],
    [
      'both choices',
      {
        issuedReturns: [
          {
            reservationId: 'res-1',
            quantity: 2,
            locationId: 'bin-a1',
            staysIssued: true,
          },
        ],
      },
    ],
  ])('refuses %s before anything is released', async (_name, dto) => {
    const { services, releaseReservation, recordTransactions } = createServices(
      { reservations: [slice('res-1')], issueRows: [issueRow('res-1', 2)] },
    );

    await expect(
      executeCancelWorkshopOrder(services, 'wo-1', dto),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'WORKSHOP_ORDER_ISSUED_PARTS_NOT_RETURNED' },
    });
    expect(releaseReservation).not.toHaveBeenCalled();
    expect(recordTransactions).not.toHaveBeenCalled();
  });

  it('cancels an order without issued parts when the list is null', async () => {
    const { services, recordTransactions } = createServices();

    await expect(
      executeCancelWorkshopOrder(services, 'wo-1', {
        issuedReturns: null as never,
      }),
    ).resolves.toMatchObject({ status: WorkshopOrderStatus.CANCELLED });
    expect(recordTransactions).not.toHaveBeenCalled();
  });

  it('refuses a part without a booking even when a bin is named', async () => {
    const { services, recordTransactions } = createServices({
      reservations: [slice('res-1')],
    });

    await expect(
      executeCancelWorkshopOrder(services, 'wo-1', {
        issuedReturns: [
          { reservationId: 'res-1', quantity: 2, locationId: 'bin-a1' },
        ],
      }),
    ).rejects.toMatchObject({
      response: { code: 'WORKSHOP_ISSUED_PART_NOT_RETURNABLE' },
    });
    expect(recordTransactions).not.toHaveBeenCalled();
  });

  it('only audits a part issued before the cutover that stays issued', async () => {
    const { services, tx, recordTransactions } = createServices({
      reservations: [slice('res-1')],
      importedSlice: { id: 'res-1' },
    });

    await executeCancelWorkshopOrder(services, 'wo-1', {
      issuedReturns: [
        { reservationId: 'res-1', quantity: 2, staysIssued: true },
      ],
    });

    expect(recordTransactions).not.toHaveBeenCalled();
    expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        entity_id: 'line-res-1',
        source: 'workshop-order-cancel-return',
        before: { quantity_consumed: 2 },
        after: { stays_issued: 2 },
      }),
    });
  });
});
