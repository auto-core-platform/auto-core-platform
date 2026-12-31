import {
  LocationType,
  PartsReservationStatus,
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
} from '@prisma/client';
import {
  executeCancelWorkshopOrder,
  executeGetCancelPreview,
} from './workshop-order-cancel.helpers.js';

function createServices(overrides?: {
  order?: Record<string, unknown> | null;
  reservations?: Array<Record<string, unknown>>;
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
  const tx = {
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
      findMany: jest.fn().mockResolvedValue(overrides?.reservations ?? []),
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
    partsReservation: {
      findMany: jest.fn().mockResolvedValue(overrides?.reservations ?? []),
    },
    storageLocation: tx.storageLocation,
    workshopBookingRequest: { findFirst: jest.fn().mockResolvedValue(null) },
    workshopEstimateVersion: tx.workshopEstimateVersion,
    laborEntry: {
      findMany: jest.fn().mockResolvedValue([
        {
          workshop_task_id: 'task-1',
          started_at: new Date(0),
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
    defaultLocations: {
      resolveWarehouseRootId: jest.fn().mockResolvedValue('wh-1'),
      lookup: jest.fn().mockResolvedValue(overrides?.defaultBinId ?? null),
    },
  };

  return { services: services as never, tx, releaseReservation };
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
