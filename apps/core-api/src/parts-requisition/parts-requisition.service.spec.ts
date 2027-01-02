import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from 'vitest';
import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  LocationType,
  PartsReservationKind,
  PartsReservationStatus,
  PartsRequisitionStatus,
  Prisma,
  PurchaseOrderStatus,
  WorkshopLineItemType,
  WorkshopOrderStatus,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import { AtpService } from '../inventory/atp.service.js';
import { PartsRequisitionService } from './parts-requisition.service.js';
import {
  passThroughPurchaseOrderCreateSavepoint,
  resetPurchaseOrderCreateSavepointPortForTests,
  setPurchaseOrderCreateSavepointPortForTests,
} from '../purchase/purchase-order-create-savepoint.js';

const tenantId = 'tenant-1';
const siteId = 'site-1';
const taskId = 'task-1';
const lineId = 'line-1';
const stockId = 'stock-1';
const locationId = 'location-1';
const vendorId = 'vendor-1';

function buildTransactionClient() {
  return {
    $queryRaw: vi.fn(),
    site: {
      findMany: vi.fn().mockResolvedValue([{ id: siteId }]),
    },
    brand: {
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
    },
    vendor: {
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
    },
    vendorArticle: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    catalogItem: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn(),
    },
    purchaseOrder: {
      create: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
    },
    purchaseOrderSequence: {
      findFirst: vi.fn().mockResolvedValue({ id: 'seq-1', current: 0 }),
      create: vi.fn().mockResolvedValue({}),
      upsert: vi.fn().mockResolvedValue({ current: 1 }),
    },
    purchaseOrderItem: {
      create: vi.fn(),
      findMany: vi.fn(),
    },
    partsRequisition: {
      create: vi.fn(),
      findFirst: vi.fn(),
      updateMany: vi.fn(),
    },
    partsRequisitionLine: {
      create: vi.fn(),
    },
    invoiceItem: { findFirst: vi.fn().mockResolvedValue(null) },
    workshopTaskLineItem: {
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn(),
    },
    workshopTask: {
      updateMany: vi.fn(),
    },
    partsReservation: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
      count: vi.fn().mockResolvedValue(0),
    },
    workshopOrder: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    storageLocation: {
      findFirst: vi.fn(),
    },
    inventoryStock: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
    },
    stockTransferLine: {
      findMany: vi.fn().mockResolvedValue([]),
    },
  };
}

function buildLine(overrides: Record<string, unknown> = {}) {
  return {
    id: lineId,
    tenant_id: tenantId,
    workshop_task_id: taskId,
    type: WorkshopLineItemType.PART,
    part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
    item_no: 'SKU-1',
    description: 'Brake pad',
    quantity: new Prisma.Decimal('2.500'),
    catalog_item_id: 'catalog-1',
    workshop_task: {
      id: taskId,
      tenant_id: tenantId,
      workshop_order: {
        id: 'order-1',
        tenant_id: tenantId,
        order_number: 'WO-1',
        status: WorkshopOrderStatus.IN_PROGRESS,
        vehicle: {
          make: 'Toyota',
          make_brand_id: 1,
        },
        stagingLocation: {
          id: 'tote-1',
          tenant_id: tenantId,
          site_id: siteId,
          deletedAt: null,
        },
      },
    },
    ...overrides,
  };
}

function buildReservation(overrides: Record<string, unknown> = {}) {
  return {
    id: 'reservation-1',
    tenant_id: tenantId,
    workshop_task_line_item_id: lineId,
    quantity: new Prisma.Decimal('1.000'),
    quantity_consumed: new Prisma.Decimal('0'),
    quantity_returned: new Prisma.Decimal('0'),
    quantity_staged: new Prisma.Decimal('0'),
    kind: PartsReservationKind.ON_HAND,
    status: PartsReservationStatus.OPEN,
    ...overrides,
  };
}

describe('PartsRequisitionService', () => {
  beforeAll(() => {
    setPurchaseOrderCreateSavepointPortForTests(
      passThroughPurchaseOrderCreateSavepoint,
    );
  });

  afterAll(() => {
    resetPurchaseOrderCreateSavepointPortForTests();
  });

  const tenantContext = {
    getTenantId: vi.fn(),
    getAuthenticatedUser: vi.fn(),
  };
  const siteContext = { getSiteId: vi.fn() };
  const atpService = {
    reserveOnHand: vi.fn(),
    sumAtp: vi.fn(),
  } as unknown as Pick<AtpService, 'reserveOnHand' | 'sumAtp'>;
  const ledgerService = {
    recordTransactions: vi.fn(),
  };
  let prisma: ReturnType<typeof buildTransactionClient> & {
    $transaction: Mock;
  };
  let tx: ReturnType<typeof buildTransactionClient>;
  let service: PartsRequisitionService;

  beforeEach(() => {
    vi.clearAllMocks();
    tx = buildTransactionClient();
    prisma = Object.assign(buildTransactionClient(), {
      $transaction: vi.fn(async (callback: (client: typeof tx) => unknown) =>
        callback(tx),
      ),
    });
    tenantContext.getTenantId.mockResolvedValue(tenantId);
    tenantContext.getAuthenticatedUser.mockReturnValue({
      tenantId,
      role: 'ADMIN',
    });
    siteContext.getSiteId.mockResolvedValue(siteId);
    vi.mocked(atpService.reserveOnHand).mockResolvedValue(undefined);
    vi.mocked(atpService.sumAtp).mockImplementation((stocks) => {
      const available = stocks.reduce(
        (sum, stock) =>
          sum.add(stock.quantity_on_hand).sub(stock.quantity_reserved),
        new Prisma.Decimal(0),
      );
      return {
        quantityOnHand: available,
        quantityReserved: new Prisma.Decimal(0),
        quantityAvailable: available,
      };
    });
    tx.inventoryStock.findMany.mockResolvedValue([]);
    tx.purchaseOrderItem.findMany.mockResolvedValue([]);
    ledgerService.recordTransactions.mockResolvedValue(undefined);
    tx.workshopTaskLineItem.findFirst.mockResolvedValue(buildLine());
    tx.storageLocation.findFirst.mockResolvedValue({
      id: locationId,
      tenant_id: tenantId,
      site_id: siteId,
      type: 'bin',
      deletedAt: null,
      site: { id: siteId, is_active: true },
    });
    tx.inventoryStock.findFirst.mockResolvedValue({
      id: stockId,
      tenant_id: tenantId,
      catalog_item_id: 'catalog-1',
      location_id: locationId,
    });
    tx.partsReservation.findMany.mockResolvedValue([]);
    tx.partsReservation.create.mockResolvedValue({
      ...buildReservation(),
      quantity: new Prisma.Decimal('1.500'),
      location_id: locationId,
      createdAt: new Date('2026-09-10T10:00:00.000Z'),
      updatedAt: new Date('2026-09-10T10:00:00.000Z'),
    });
    tx.workshopTask.updateMany.mockResolvedValue({ count: 1 });
    tx.$queryRaw.mockResolvedValue([]);

    service = new PartsRequisitionService(
      prisma as never,
      tenantContext as never,
      siteContext as never,
      atpService as never,
      ledgerService as never,
    );
  });

  it('creates one OPEN ON_HAND Decimal reservation for the requested line and increments the task version', async () => {
    const result = await service.createOnHandReservation({
      workshopTaskLineItemId: lineId,
      quantity: 1.5,
      locationId,
    });

    expect(atpService.reserveOnHand).toHaveBeenCalledWith(
      { stockId, quantity: new Prisma.Decimal('1.5') },
      tx,
    );
    expect(tx.partsReservation.create).toHaveBeenCalledWith({
      data: {
        tenant_id: tenantId,
        workshop_task_line_item_id: lineId,
        quantity: new Prisma.Decimal('1.5'),
        kind: PartsReservationKind.ON_HAND,
        status: PartsReservationStatus.OPEN,
        location_id: locationId,
      },
    });
    expect(tx.workshopTask.updateMany).toHaveBeenCalledWith({
      where: { id: taskId, tenant_id: tenantId },
      data: { line_items_version: { increment: 1 } },
    });
    expect(result.quantity).toBe('1.5');
  });

  it('consumes staged quantity FIFO and records WORKSHOP_CONSUMPTION', async () => {
    const stagedReservation = buildReservation({
      status: PartsReservationStatus.STAGED,
      quantity: new Prisma.Decimal('1.5'),
      quantity_staged: new Prisma.Decimal('1.5'),
      tote_cost_basis: new Prisma.Decimal('10'),
      createdAt: new Date('2026-09-10T10:00:00.000Z'),
    });
    tx.partsReservation.findFirst
      .mockResolvedValueOnce({ workshop_task_line_item_id: lineId })
      .mockResolvedValueOnce({
        ...stagedReservation,
        quantity_consumed: new Prisma.Decimal('1.5'),
        quantity_staged: new Prisma.Decimal('0'),
        status: PartsReservationStatus.FULFILLED,
      });
    tx.workshopTaskLineItem.findFirst.mockResolvedValue({
      ...buildLine(),
      workshop_task: {
        workshop_order: { id: 'order-1', staging_location_id: 'tote-1' },
      },
    });
    tx.$queryRaw.mockResolvedValue([{ id: 'order-1' }]);
    tx.partsReservation.findMany
      .mockResolvedValueOnce([stagedReservation])
      .mockResolvedValueOnce([
        {
          quantity_consumed: new Prisma.Decimal('1.5'),
          quantity_staged: new Prisma.Decimal('0'),
        },
      ]);
    tx.partsReservation.updateMany.mockResolvedValue({ count: 1 });

    const result = await service.consumeReservation('reservation-1', {
      quantity: 1.5,
    });

    expect(result.quantityConsumed).toBe('1.5');
    // Nothing is staged for the order any more, so its tote is free again (AUT-4436).
    expect(tx.workshopOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { staging_location_id: null } }),
    );
    expect(ledgerService.recordTransactions).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          type: 'WORKSHOP_CONSUMPTION',
          quantity: new Prisma.Decimal('-1.5'),
          costBasis: new Prisma.Decimal('10'),
          partsReservationId: 'reservation-1',
        }),
      ],
      tx,
    );
    expect(tx.partsReservation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: PartsReservationStatus.FULFILLED,
        }),
      }),
    );
  });

  it('rejects service consumption above staged quantity before ledger writes', async () => {
    const stagedReservation = buildReservation({
      status: PartsReservationStatus.STAGED,
      quantity_staged: new Prisma.Decimal('1.5'),
    });
    tx.partsReservation.findFirst.mockResolvedValue({
      workshop_task_line_item_id: lineId,
    });
    tx.workshopTaskLineItem.findFirst.mockResolvedValue({
      ...buildLine(),
      workshop_task: {
        workshop_order: { staging_location_id: 'tote-1' },
      },
    });
    tx.partsReservation.findMany.mockResolvedValue([stagedReservation]);

    await expect(
      service.consumeReservation('reservation-1', { quantity: 1.501 }),
    ).rejects.toThrow(ConflictException);
    expect(ledgerService.recordTransactions).not.toHaveBeenCalled();
  });

  it('releases leftover demand and keeps consumed line quantity billable', async () => {
    const reservation = buildReservation({
      status: PartsReservationStatus.ORDERED,
      quantity: new Prisma.Decimal('4'),
      quantity_consumed: new Prisma.Decimal('1.5'),
      quantity_returned: new Prisma.Decimal('0'),
      quantity_staged: new Prisma.Decimal('0'),
      kind: PartsReservationKind.REQUISITION,
    });
    tx.partsReservation.findFirst
      .mockResolvedValueOnce({
        ...reservation,
        workshop_task_line_item: {
          id: lineId,
          workshop_task_id: taskId,
          catalog_item_id: 'catalog-1',
          workshop_task: {
            workshop_order: { staging_location_id: 'tote-1' },
          },
        },
      })
      .mockResolvedValueOnce(reservation);
    tx.partsReservation.findMany.mockResolvedValue([
      {
        ...reservation,
        status: PartsReservationStatus.CANCELLED,
        quantity_returned: new Prisma.Decimal('2.5'),
      },
    ]);
    tx.partsReservation.updateMany.mockResolvedValue({ count: 1 });

    // AUT-644: the deposit of the part is read after the part took the consumed quantity.
    tx.workshopTaskLineItem.findMany.mockResolvedValue([
      {
        id: 'core-1',
        line_kind: 'CORE_CHARGE',
        linked_line: { quantity: new Prisma.Decimal('1') },
      },
    ]);

    const result = await service.releaseReservation('reservation-1', {});

    expect(result.status).toBe(PartsReservationStatus.ORDERED);
    expect(tx.workshopTaskLineItem.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          quantity: new Prisma.Decimal('1.5'),
          part_execution_status: WorkshopPartLineExecutionStatus.CONSUMED,
        },
      }),
    );
    expect(ledgerService.recordTransactions).not.toHaveBeenCalled();
    expect(tx.workshopTaskLineItem.updateMany).toHaveBeenCalledWith({
      where: { id: 'core-1', tenant_id: tenantId },
      data: expect.objectContaining({ quantity: new Prisma.Decimal('1') }),
    });
  });

  it('does not shrink the line quantity while a sibling slice remains active', async () => {
    const released = buildReservation({
      status: PartsReservationStatus.OPEN,
      quantity: new Prisma.Decimal('2'),
      kind: PartsReservationKind.REQUISITION,
    });
    tx.partsReservation.findFirst
      .mockResolvedValueOnce({
        ...released,
        workshop_task_line_item: {
          id: lineId,
          workshop_task_id: taskId,
          catalog_item_id: 'catalog-1',
          workshop_task: {
            workshop_order: { staging_location_id: 'tote-1' },
          },
        },
      })
      .mockResolvedValueOnce({
        ...released,
        status: PartsReservationStatus.CANCELLED,
      });
    tx.partsReservation.findMany.mockResolvedValue([
      {
        ...released,
        status: PartsReservationStatus.CANCELLED,
      },
      {
        status: PartsReservationStatus.STAGED,
        quantity: new Prisma.Decimal('2'),
        quantity_consumed: new Prisma.Decimal('0'),
        quantity_returned: new Prisma.Decimal('0'),
        quantity_staged: new Prisma.Decimal('2'),
      },
    ]);
    tx.partsReservation.updateMany.mockResolvedValue({ count: 1 });

    await service.releaseReservation('reservation-1', {});

    expect(tx.workshopTaskLineItem.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          part_execution_status: WorkshopPartLineExecutionStatus.STAGED,
        },
      }),
    );
    expect(
      tx.workshopTaskLineItem.updateMany.mock.calls[0][0].data,
    ).not.toHaveProperty('quantity');
  });

  it('requires a return location for staged release', async () => {
    tx.partsReservation.findFirst.mockResolvedValue({
      ...buildReservation({
        status: PartsReservationStatus.STAGED,
        quantity_staged: new Prisma.Decimal('1.5'),
      }),
      workshop_task_line_item: {
        id: lineId,
        workshop_task_id: taskId,
        catalog_item_id: 'catalog-1',
        workshop_task: {
          workshop_order: { staging_location_id: 'tote-1' },
        },
      },
    });

    await expect(
      service.releaseReservation('reservation-1', {}),
    ).rejects.toThrow(UnprocessableEntityException);
  });

  it('rejects release of a fulfilled reservation', async () => {
    tx.partsReservation.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ status: PartsReservationStatus.FULFILLED });

    await expect(
      service.releaseReservation('reservation-1', {}),
    ).rejects.toThrow(UnprocessableEntityException);
  });

  it('rejects allocation beyond consumed plus active demand without side effects', async () => {
    tx.partsReservation.findMany.mockResolvedValue([
      buildReservation({ quantity: new Prisma.Decimal('2.500') }),
    ]);

    await expect(
      service.createOnHandReservation({
        workshopTaskLineItemId: lineId,
        quantity: 0.001,
        locationId,
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(atpService.reserveOnHand).not.toHaveBeenCalled();
    expect(tx.partsReservation.create).not.toHaveBeenCalled();
    expect(tx.workshopTask.updateMany).not.toHaveBeenCalled();
  });

  it('rejects allocation beyond consumed demand even when the reservation is no longer active', async () => {
    tx.partsReservation.findMany.mockResolvedValue([
      buildReservation({
        quantity: new Prisma.Decimal('2.000'),
        quantity_consumed: new Prisma.Decimal('2.000'),
        status: PartsReservationStatus.FULFILLED,
      }),
    ]);

    await expect(
      service.createOnHandReservation({
        workshopTaskLineItemId: lineId,
        quantity: 0.501,
        locationId,
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(atpService.reserveOnHand).not.toHaveBeenCalled();
    expect(tx.partsReservation.create).not.toHaveBeenCalled();
    expect(tx.workshopTask.updateMany).not.toHaveBeenCalled();
  });

  it('does not merge a reservation with another line that has the same SKU', async () => {
    tx.partsReservation.findMany.mockResolvedValue([]);
    tx.workshopTaskLineItem.findFirst.mockResolvedValue(
      buildLine({ item_no: 'SKU-1', id: 'line-2' }),
    );
    tx.partsReservation.create.mockResolvedValue({
      ...buildReservation({ workshop_task_line_item_id: 'line-2' }),
      id: 'reservation-2',
      location_id: locationId,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    await service.createOnHandReservation({
      workshopTaskLineItemId: 'line-2',
      quantity: 1,
      locationId,
    });

    expect(tx.partsReservation.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        workshop_task_line_item_id: 'line-2',
      }),
    });
  });

  it('surfaces a zero-row ATP update as a conflict without creating a slice', async () => {
    vi
      .mocked(atpService.reserveOnHand)
      .mockRejectedValue(new ConflictException('Insufficient ATP'));

    await expect(
      service.createOnHandReservation({
        workshopTaskLineItemId: lineId,
        quantity: 1,
        locationId,
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(tx.partsReservation.create).not.toHaveBeenCalled();
    expect(tx.workshopTask.updateMany).not.toHaveBeenCalled();
  });

  it('requires a bin source location through the authorization predicate', async () => {
    tx.storageLocation.findFirst.mockResolvedValue(null);

    await expect(
      service.createOnHandReservation({
        workshopTaskLineItemId: lineId,
        quantity: 1,
        locationId,
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);

    expect(tx.storageLocation.findFirst).toHaveBeenCalledWith({
      where: {
        id: locationId,
        tenant_id: tenantId,
        site_id: siteId,
        deletedAt: null,
        type: LocationType.bin,
        site: { is_active: true },
      },
      select: { id: true, site_id: true },
    });
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('rejects a line that is not authorized through the active site', async () => {
    tx.workshopTaskLineItem.findFirst.mockResolvedValue(null);

    await expect(
      service.createOnHandReservation({
        workshopTaskLineItemId: lineId,
        quantity: 1,
        locationId,
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('rejects a non-catalog PART line on the active site with NOT_A_CATALOG_LINE before locking or reserving', async () => {
    // Models the database: only a lookup that does not filter on catalog_item_id returns a free-text line.
    tx.workshopTaskLineItem.findFirst.mockImplementation(async ({ where }) =>
      where.catalog_item_id ? null : buildLine({ catalog_item_id: null }),
    );

    const error = await service
      .createOnHandReservation({
        workshopTaskLineItemId: lineId,
        quantity: 1,
        locationId,
      })
      .catch((caught: unknown) => caught);

    expect(error).toMatchObject({
      response: { code: 'NOT_A_CATALOG_LINE' },
    });
    expect((error as Error).message).toMatch(/catalog-backed part line/);
    expect((error as Error).message).not.toMatch(/site/i);
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    expect(atpService.reserveOnHand).not.toHaveBeenCalled();
    expect(tx.partsReservation.create).not.toHaveBeenCalled();
    expect(tx.workshopTask.updateMany).not.toHaveBeenCalled();
  });

  it('keeps the active-site error for a line on another site, without a catalog code', async () => {
    tx.workshopTaskLineItem.findFirst.mockResolvedValue(null);

    const error = await service
      .createOnHandReservation({
        workshopTaskLineItemId: lineId,
        quantity: 1,
        locationId,
      })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(UnprocessableEntityException);
    expect((error as Error).message).toBe(
      'Workshop task line is not available in the active site.',
    );
    expect(error).not.toMatchObject({ response: { code: expect.anything() } });
    expect(tx.workshopTaskLineItem.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: lineId,
          tenant_id: tenantId,
          workshop_task: expect.objectContaining({
            workshop_order: expect.objectContaining({
              tenant_id: tenantId,
              site_id: siteId,
            }),
          }),
        }),
      }),
    );
    expect(atpService.reserveOnHand).not.toHaveBeenCalled();
  });

  it('rejects cancelled workshop lines before reserving ATP or creating a reservation', async () => {
    tx.workshopTaskLineItem.findFirst.mockImplementation(async ({ where }) => {
      expect(where.OR).toEqual(
        expect.arrayContaining([
          { part_execution_status: null },
          {
            part_execution_status: {
              not: WorkshopPartLineExecutionStatus.CANCELLED,
            },
          },
        ]),
      );
      return null;
    });

    await expect(
      service.createOnHandReservation({
        workshopTaskLineItemId: lineId,
        quantity: 1,
        locationId,
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);

    expect(atpService.reserveOnHand).not.toHaveBeenCalled();
    expect(tx.partsReservation.create).not.toHaveBeenCalled();
    expect(tx.workshopTask.updateMany).not.toHaveBeenCalled();
  });

  it('rejects a TECH service context before mutation', async () => {
    tenantContext.getAuthenticatedUser.mockReturnValue({
      tenantId,
      role: 'TECH',
    });

    await expect(
      service.createOnHandReservation({
        workshopTaskLineItemId: lineId,
        quantity: 1,
        locationId,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects TECH access to shortage reads before querying lines', async () => {
    tenantContext.getAuthenticatedUser.mockReturnValue({
      tenantId,
      role: 'TECH',
    });

    await expect(service.getShortages({})).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    expect(prisma.workshopTaskLineItem.findMany).not.toHaveBeenCalled();
  });

  it('locks rows in task, line, reservation, then stock order', async () => {
    tx.partsReservation.findMany.mockResolvedValue([
      buildReservation({ id: 'reservation-2' }),
      buildReservation({ id: 'reservation-1' }),
    ]);

    await service.createOnHandReservation({
      workshopTaskLineItemId: lineId,
      quantity: 0.5,
      locationId,
    });

    const lockSql = tx.$queryRaw.mock.calls.map(([strings]) =>
      strings.join(' '),
    );
    expect(lockSql).toHaveLength(4);
    expect(lockSql[0]).toContain('FROM workshop_tasks');
    expect(lockSql[1]).toContain('FROM workshop_task_line_items');
    expect(lockSql[2]).toContain('FROM parts_reservations');
    expect(lockSql[3]).toContain('FROM inventory_stocks');
  });

  it('calculates shortages without resurrecting consumed demand', async () => {
    tx.workshopTaskLineItem.findMany.mockResolvedValue([
      {
        ...buildLine(),
        quantity: new Prisma.Decimal('5.000'),
        parts_reservations: [
          buildReservation({
            quantity: new Prisma.Decimal('4.000'),
            quantity_consumed: new Prisma.Decimal('2.000'),
            quantity_staged: new Prisma.Decimal('1.000'),
          }),
          buildReservation({
            id: 'cancelled',
            quantity: new Prisma.Decimal('2.000'),
            status: PartsReservationStatus.CANCELLED,
          }),
        ],
      },
    ]);

    const result = await service.getShortages({});

    expect(result.data).toHaveLength(1);
    expect(result.data[0]).toEqual(
      expect.objectContaining({
        lineQuantity: '5',
        consumedQuantity: '2',
        activeCommitment: '2',
        shortageQuantity: '1',
      }),
    );
  });

  it('returns only positive shortages and scopes shortage reads to the active site', async () => {
    tx.workshopTaskLineItem.findMany.mockResolvedValue([
      {
        ...buildLine({
          quantity: new Prisma.Decimal('2.000'),
          workshop_task: {
            ...buildLine().workshop_task,
            workshop_order: {
              ...buildLine().workshop_task.workshop_order,
              stagingLocation: {
                id: 'tote-1',
                tenant_id: tenantId,
                site_id: siteId,
                deletedAt: null,
              },
            },
          },
        }),
        parts_reservations: [
          buildReservation({
            quantity: new Prisma.Decimal('2.000'),
            quantity_consumed: new Prisma.Decimal('2.000'),
          }),
        ],
      },
    ]);

    const result = await service.getShortages({});

    expect(result.data).toEqual([]);
    expect(tx.workshopTaskLineItem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: tenantId,
          workshop_task: expect.objectContaining({
            workshop_order: expect.objectContaining({
              site_id: siteId,
            }),
          }),
        }),
      }),
    );
  });

  describe('shortage coverage (AUT-2763)', () => {
    function shortageLine(quantity: string) {
      return [
        {
          ...buildLine({ quantity: new Prisma.Decimal(quantity) }),
          catalog_item_id: 'catalog-1',
          parts_reservations: [],
        },
      ];
    }

    function binStock(id: string, onHand: string, reserved = '0') {
      return {
        id,
        catalog_item_id: 'catalog-1',
        location_id: `bin-${id}`,
        quantity_on_hand: new Prisma.Decimal(onHand),
        quantity_reserved: new Prisma.Decimal(reserved),
        location: { type: LocationType.bin },
      };
    }

    it('reports free stock and the bin that covers the whole shortage', async () => {
      tx.workshopTaskLineItem.findMany.mockResolvedValue(shortageLine('4.000'));
      tx.inventoryStock.findMany.mockResolvedValue([
        binStock('a', '3'),
        binStock('b', '25', '5'),
      ]);

      const result = await service.getShortages({});

      expect(result.data[0]).toEqual(
        expect.objectContaining({
          freeQuantity: '23',
          reserveLocationId: 'bin-b',
          openOrderQuantity: '0',
          openOrders: [],
        }),
      );
      expect(tx.inventoryStock.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: tenantId,
            site_id: siteId,
            catalog_item_id: { in: ['catalog-1'] },
          }),
        }),
      );
    });

    it('offers no reserve bin when only several bins together cover the shortage', async () => {
      tx.workshopTaskLineItem.findMany.mockResolvedValue(shortageLine('4.000'));
      tx.inventoryStock.findMany.mockResolvedValue([
        binStock('a', '2'),
        binStock('b', '3'),
      ]);

      const result = await service.getShortages({});

      expect(result.data[0]?.freeQuantity).toBe('5');
      expect(result.data[0]?.reserveLocationId).toBeNull();
    });

    it('lists open, not job-bound order quantities with their order, scoped to tenant and site', async () => {
      tx.workshopTaskLineItem.findMany.mockResolvedValue(shortageLine('2.000'));
      tx.purchaseOrderItem.findMany.mockResolvedValueOnce([
        {
          catalog_item_id: 'catalog-1',
          quantity: new Prisma.Decimal('10'),
          quantity_received: new Prisma.Decimal('4'),
          purchase_order: { id: 'po-1', order_number: 'PO-2026-0006' },
        },
        {
          catalog_item_id: 'catalog-1',
          quantity: new Prisma.Decimal('3'),
          quantity_received: new Prisma.Decimal('3'),
          purchase_order: { id: 'po-2', order_number: 'PO-2026-0007' },
        },
      ]);

      const result = await service.getShortages({});

      expect(result.data[0]?.freeQuantity).toBe('0');
      expect(result.data[0]?.openOrderQuantity).toBe('6');
      expect(result.data[0]?.openOrders).toEqual([
        { purchaseOrderId: 'po-1', orderNumber: 'PO-2026-0006', quantity: '6' },
      ]);
      expect(tx.purchaseOrderItem.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: tenantId,
            parts_reservation: { is: null },
            purchase_order: expect.objectContaining({
              tenant_id: tenantId,
              site_id: siteId,
              status: {
                in: [PurchaseOrderStatus.SENT, PurchaseOrderStatus.PARTIAL],
              },
            }),
          }),
        }),
      );
    });

    it('proposes the vendor last ordered from at the site before the article listings (AUT-2781)', async () => {
      tx.workshopTaskLineItem.findMany.mockResolvedValue(shortageLine('2.000'));
      tx.purchaseOrderItem.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          {
            catalog_item_id: 'catalog-1',
            purchase_order: { vendor_id: 'vendor-last' },
          },
        ]);
      tx.vendorArticle.findMany.mockResolvedValue([
        { catalog_item_id: 'catalog-1', vendor_id: 'vendor-listed' },
        { catalog_item_id: 'catalog-1', vendor_id: 'vendor-last' },
      ]);

      const result = await service.getShortages({});

      expect(result.data[0]?.suggestedVendorIds).toEqual([
        'vendor-last',
        'vendor-listed',
      ]);
      expect(tx.purchaseOrderItem.findMany).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: tenantId,
            purchase_order: expect.objectContaining({
              tenant_id: tenantId,
              site_id: siteId,
            }),
          }),
        }),
      );
      expect(tx.vendorArticle.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ tenant_id: tenantId }),
        }),
      );
    });

    function orderLine(itemId: string, vendor: string, createdAt: Date) {
      return {
        catalog_item_id: itemId,
        purchase_order: { vendor_id: vendor, createdAt },
      };
    }

    /** Coverage reads the same delegate; only the history selects the order date. */
    const isHistoryQuery = (args: {
      select?: { purchase_order?: { select?: { createdAt?: boolean } } };
    }) => args.select?.purchase_order?.select?.createdAt === true;

    function mockOrderHistory(rows: unknown[]) {
      tx.purchaseOrderItem.findMany.mockImplementation((args) =>
        Promise.resolve(isHistoryQuery(args) ? rows : []),
      );
    }

    const historyQueries = () =>
      tx.purchaseOrderItem.findMany.mock.calls.filter(([args]) =>
        isHistoryQuery(args),
      );

    it('reads the order history of several articles in one query, only for lines still short (AUT-2782)', async () => {
      const line = (itemId: string, reserved: string) => ({
        ...buildLine({ id: `line-${itemId}` }),
        catalog_item_id: itemId,
        parts_reservations: [
          buildReservation({ quantity: new Prisma.Decimal(reserved) }),
        ],
      });
      tx.workshopTaskLineItem.findMany.mockResolvedValue([
        line('catalog-1', '0'),
        line('catalog-2', '0'),
        line('catalog-3', '1'),
        line('catalog-covered', '2.500'),
      ]);
      mockOrderHistory([]);

      await service.getShortages({});

      expect(historyQueries()).toHaveLength(1);
      expect(historyQueries()[0]?.[0]).toEqual(
        expect.objectContaining({
          where: expect.objectContaining({
            catalog_item_id: {
              in: ['catalog-1', 'catalog-2', 'catalog-3'],
            },
          }),
        }),
      );
      // Prices and the article listings of the vendor proposal, each in one query.
      expect(tx.vendorArticle.findMany).toHaveBeenCalledTimes(2);
    });

    it('adds the last price per vendor and the order history of active vendors, scoped to the tenant (AUT-2782)', async () => {
      tx.workshopTaskLineItem.findMany.mockResolvedValue([
        {
          ...shortageLine('2.000')[0],
          catalog_item: { cost_price: null, brand_id: 7, brand: null },
        },
      ]);
      tx.vendorArticle.findMany.mockResolvedValue([
        {
          catalog_item_id: 'catalog-1',
          vendor_id: 'v-1',
          last_cost: new Prisma.Decimal('11.90'),
        },
        {
          catalog_item_id: 'catalog-1',
          vendor_id: 'v-1',
          last_cost: new Prisma.Decimal('9.00'),
        },
      ]);
      const lastOrderedAt = new Date();
      mockOrderHistory([
        orderLine('catalog-1', 'v-gone', lastOrderedAt),
        orderLine('catalog-1', 'v-1', new Date(lastOrderedAt.getTime() - 1000)),
        orderLine('catalog-1', 'v-1', lastOrderedAt),
      ]);
      tx.vendor.findMany.mockResolvedValue([
        { id: 'v-1', name: 'Teile Nord', supportedBrands: [{ id: 7 }] },
      ]);

      const result = await service.getShortages({});

      expect(result.data[0]).toEqual(
        expect.objectContaining({
          vendorCosts: [{ vendorId: 'v-1', unitCost: '11.90' }],
          vendorHistory: [
            {
              vendorId: 'v-1',
              vendorName: 'Teile Nord',
              brandIds: [7],
              lastOrderedAt,
            },
          ],
          brandHasVendor: false,
        }),
      );
      expect(tx.vendorArticle.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ tenant_id: tenantId }),
        }),
      );
      expect(historyQueries()).toEqual([
        [
          expect.objectContaining({
            where: {
              tenant_id: tenantId,
              catalog_item_id: { in: ['catalog-1'] },
              purchase_order: {
                tenant_id: tenantId,
                site_id: siteId,
                status: { not: PurchaseOrderStatus.CANCELLED },
              },
            },
          }),
        ],
      ]);
      expect(tx.vendor.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: tenantId,
            is_active: true,
          }),
        }),
      );
      expect(tx.brand.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: { in: [7] },
            vendors: { some: { tenant_id: tenantId, is_active: true } },
          },
        }),
      );
    });

    it('skips coverage lookups for lines without a catalog item', async () => {
      tx.workshopTaskLineItem.findMany.mockResolvedValue([
        { ...buildLine(), catalog_item_id: null, parts_reservations: [] },
      ]);

      const result = await service.getShortages({});

      expect(result.data[0]).toEqual(
        expect.objectContaining({
          freeQuantity: '0',
          reserveLocationId: null,
          openOrders: [],
        }),
      );
      expect(tx.inventoryStock.findMany).not.toHaveBeenCalled();
      expect(tx.purchaseOrderItem.findMany).not.toHaveBeenCalled();
      expect(tx.vendorArticle.findMany).not.toHaveBeenCalled();
    });
  });

  describe('createRequisitionSheet', () => {
    function buildCandidateLine(makeBrandId: number | null) {
      return {
        id: lineId,
        workshop_task_id: taskId,
        quantity: new Prisma.Decimal('2.500'),
        workshop_task: {
          workshop_order: {
            id: 'order-1',
            order_number: 'WO-1',
            vehicle: { make_brand_id: makeBrandId },
          },
        },
      };
    }

    it('creates a DRAFT requisition with an OPEN REQUISITION slice', async () => {
      tx.brand.findFirst.mockResolvedValue({ id: 1 });
      tx.workshopTaskLineItem.findMany.mockResolvedValue([
        buildCandidateLine(1),
      ]);
      tx.partsRequisition.create.mockResolvedValue({ id: 'requisition-1' });
      tx.partsRequisitionLine.create.mockResolvedValue({
        id: 'requisition-line-1',
      });
      tx.partsRequisition.findFirst.mockResolvedValue({
        id: 'requisition-1',
        tenant_id: tenantId,
        vehicle_make_brand_id: 1,
        status: PartsRequisitionStatus.DRAFT,
        createdAt: new Date(),
        updatedAt: new Date(),
        lines: [
          {
            id: 'requisition-line-1',
            createdAt: new Date(),
            updatedAt: new Date(),
            reservation: {
              id: 'reservation-1',
              workshop_task_line_item_id: lineId,
              quantity: new Prisma.Decimal('1.500'),
              status: PartsReservationStatus.OPEN,
              purchase_order_item_id: null,
              createdAt: new Date(),
              updatedAt: new Date(),
              workshop_task_line_item: {
                item_no: 'SKU-1',
                description: 'Brake pad',
                workshop_task: {
                  workshop_order: { id: 'order-1', order_number: 'WO-1' },
                },
              },
            },
          },
        ],
      });

      const result = await service.createRequisitionSheet({
        vehicleMakeBrandId: 1,
        items: [{ workshopTaskLineItemId: lineId, quantity: 1.5 }],
      });

      expect(tx.brand.findFirst).toHaveBeenCalledWith({
        where: {
          id: 1,
          tenant_id: tenantId,
          isVehicleMake: true,
        },
        select: { id: true },
      });
      expect(tx.partsRequisition.create).toHaveBeenCalledWith({
        data: {
          tenant_id: tenantId,
          vehicle_make_brand_id: 1,
          status: PartsRequisitionStatus.DRAFT,
        },
        select: { id: true },
      });
      expect(tx.partsReservation.create).toHaveBeenCalledWith({
        data: {
          tenant_id: tenantId,
          workshop_task_line_item_id: lineId,
          quantity: new Prisma.Decimal('1.5'),
          kind: PartsReservationKind.REQUISITION,
          status: PartsReservationStatus.OPEN,
          requisition_line_id: 'requisition-line-1',
        },
      });
      expect(tx.workshopTask.updateMany).toHaveBeenCalledWith({
        where: { tenant_id: tenantId, id: { in: [taskId] } },
        data: { line_items_version: { increment: 1 } },
      });
      expect(result.status).toBe(PartsRequisitionStatus.DRAFT);
      expect(result.lines).toHaveLength(1);
    });

    it('rejects a line from a different vehicle make', async () => {
      tx.brand.findFirst.mockResolvedValue({ id: 1 });
      tx.workshopTaskLineItem.findMany.mockResolvedValue([
        buildCandidateLine(2),
      ]);

      await expect(
        service.createRequisitionSheet({
          vehicleMakeBrandId: 1,
          items: [{ workshopTaskLineItemId: lineId, quantity: 1 }],
        }),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);

      expect(tx.partsReservation.create).not.toHaveBeenCalled();
    });

    it('raises a requisition without a brand for a vehicle that has none (AUT-2780)', async () => {
      tx.workshopTaskLineItem.findMany.mockResolvedValue([
        buildCandidateLine(null),
      ]);
      tx.partsRequisition.create.mockResolvedValue({ id: 'requisition-1' });
      tx.partsRequisitionLine.create.mockResolvedValue({
        id: 'requisition-line-1',
      });
      tx.partsRequisition.findFirst.mockResolvedValue({
        id: 'requisition-1',
        tenant_id: tenantId,
        vehicle_make_brand_id: null,
        status: PartsRequisitionStatus.DRAFT,
        createdAt: new Date(),
        updatedAt: new Date(),
        lines: [],
      });

      const result = await service.createRequisitionSheet({
        items: [{ workshopTaskLineItemId: lineId, quantity: 1 }],
      });

      expect(tx.brand.findFirst).not.toHaveBeenCalled();
      expect(tx.partsRequisition.create).toHaveBeenCalledWith({
        data: {
          tenant_id: tenantId,
          vehicle_make_brand_id: null,
          status: PartsRequisitionStatus.DRAFT,
        },
        select: { id: true },
      });
      expect(result.vehicleMakeBrandId).toBeNull();
    });

    it('rejects a brand-less request for a line whose vehicle has a brand', async () => {
      tx.workshopTaskLineItem.findMany.mockResolvedValue([
        buildCandidateLine(2),
      ]);

      await expect(
        service.createRequisitionSheet({
          items: [{ workshopTaskLineItemId: lineId, quantity: 1 }],
        }),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);

      expect(tx.partsRequisition.create).not.toHaveBeenCalled();
    });
  });

  describe('orderShortages (AUT-2758)', () => {
    it('raises the requisition and orders it inside one transaction, so a rejected order leaves nothing behind', async () => {
      tx.$queryRaw.mockResolvedValue([{ id: siteId, is_active: true }]);
      tx.brand.findFirst.mockResolvedValue({ id: 1 });
      tx.workshopTaskLineItem.findMany.mockResolvedValue([
        {
          id: lineId,
          workshop_task_id: taskId,
          quantity: new Prisma.Decimal('2.500'),
          workshop_task: {
            workshop_order: {
              id: 'order-1',
              order_number: 'WO-1',
              vehicle: { make_brand_id: 1 },
            },
          },
        },
      ]);
      tx.partsRequisition.create.mockResolvedValue({ id: 'requisition-1' });
      tx.partsRequisitionLine.create.mockResolvedValue({ id: 'line-1' });
      tx.partsRequisition.findFirst.mockResolvedValue({
        id: 'requisition-1',
        tenant_id: tenantId,
        vehicle_make_brand_id: 1,
        status: PartsRequisitionStatus.DRAFT,
        createdAt: new Date(),
        updatedAt: new Date(),
        lines: [
          {
            id: 'line-1',
            createdAt: new Date(),
            updatedAt: new Date(),
            reservation: {
              id: 'reservation-1',
              workshop_task_line_item_id: lineId,
              quantity: new Prisma.Decimal('1'),
              status: PartsReservationStatus.OPEN,
              purchase_order_item_id: null,
              createdAt: new Date(),
              updatedAt: new Date(),
              workshop_task_line_item: {
                item_no: 'SKU-1',
                description: 'Brake pad',
                workshop_task: {
                  workshop_order: { id: 'order-1', order_number: 'WO-1' },
                },
              },
            },
          },
        ],
      });
      tx.partsReservation.findMany
        .mockResolvedValueOnce([]) // already-ordered check across makes
        .mockResolvedValueOnce([]) // sheet creation
        .mockResolvedValueOnce([
          {
            id: 'reservation-1',
            quantity: new Prisma.Decimal('1'),
            status: PartsReservationStatus.OPEN,
            kind: PartsReservationKind.REQUISITION,
            purchase_order_item_id: null,
            requisition_line: { requisition_id: 'requisition-1' },
            workshop_task_line_item: {
              catalog_item_id: 'catalog-1',
              workshop_task: { workshop_order: { site_id: siteId } },
            },
          },
        ]);
      tx.vendor.findFirst.mockResolvedValue(null);

      await expect(
        service.orderShortages({
          vendorId,
          items: [
            { workshopTaskLineItemId: lineId, quantity: 1, unitCost: 10 },
          ],
        }),
      ).rejects.toBeInstanceOf(NotFoundException);

      // Requisition and order share one transaction: the rejection rolls the requisition back with it.
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(tx.partsRequisition.create).toHaveBeenCalledTimes(1);
      expect(tx.purchaseOrder.create).not.toHaveBeenCalled();
    });

    it('rejects the same workshop line twice before touching the database', async () => {
      expect(() =>
        service.orderShortages({
          vendorId,
          items: [
            { workshopTaskLineItemId: lineId, quantity: 1, unitCost: 10 },
            { workshopTaskLineItemId: lineId, quantity: 1, unitCost: 10 },
          ],
        }),
      ).toThrow(UnprocessableEntityException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('createPurchaseOrderForRequisition', () => {
    beforeEach(() => {
      tx.$queryRaw.mockResolvedValue([{ id: siteId, is_active: true }]);
    });

    it('creates one linked purchase order item per reservation slice', async () => {
      tx.partsRequisition.findFirst.mockResolvedValue({
        id: 'requisition-1',
        status: PartsRequisitionStatus.DRAFT,
      });
      tx.partsReservation.findMany
        .mockResolvedValueOnce([
          {
            id: 'reservation-1',
            quantity: new Prisma.Decimal('1.5'),
            status: PartsReservationStatus.OPEN,
            kind: PartsReservationKind.REQUISITION,
            purchase_order_item_id: null,
            requisition_line: { requisition_id: 'requisition-1' },
            workshop_task_line_item: {
              catalog_item_id: 'catalog-1',
              workshop_task: { workshop_order: { site_id: siteId } },
            },
          },
        ])
        .mockResolvedValue([]);
      tx.vendor.findFirst.mockResolvedValue({
        id: vendorId,
        name: 'Vendor',
        supportedBrands: [],
      });
      tx.catalogItem.findMany.mockResolvedValue([
        { id: 'catalog-1', brand_id: null, brand: null },
      ]);
      tx.purchaseOrder.create.mockResolvedValue({ id: 'po-1' });
      tx.purchaseOrderItem.create.mockResolvedValue({ id: 'poi-1' });
      tx.partsReservation.updateMany.mockResolvedValue({ count: 1 });
      tx.purchaseOrder.findFirst.mockResolvedValue({
        id: 'po-1',
        vendor_id: vendorId,
        status: PurchaseOrderStatus.DRAFT,
        order_number: 'PO-2026-0001',
        vendor: {},
        items: [
          {
            id: 'poi-1',
            quantity: new Prisma.Decimal('1.5'),
            quantity_received: new Prisma.Decimal(0),
            unit_cost: new Prisma.Decimal('10'),
            catalog_item_id: 'catalog-1',
          },
        ],
        createdAt: new Date(),
      });

      const result = await service.createPurchaseOrderForRequisition(
        'requisition-1',
        { vendorId, items: [{ reservationId: 'reservation-1', unitCost: 10 }] },
      );

      expect(tx.purchaseOrder.create).toHaveBeenCalledWith({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          vendor_id: vendorId,
          order_number: expect.any(String),
          status: PurchaseOrderStatus.DRAFT,
        },
        select: { id: true },
      });
      expect(tx.purchaseOrderItem.create).toHaveBeenCalledWith({
        data: {
          tenant_id: tenantId,
          purchase_order_id: 'po-1',
          line_no: 0,
          catalog_item_id: 'catalog-1',
          quantity: new Prisma.Decimal('1.5'),
          unit_cost: 10,
          quantity_received: 0,
        },
        select: { id: true },
      });
      expect(tx.partsReservation.updateMany).toHaveBeenCalledWith({
        where: {
          tenant_id: tenantId,
          id: 'reservation-1',
          purchase_order_item_id: null,
          status: {
            in: [PartsReservationStatus.OPEN, PartsReservationStatus.ORDERED],
          },
        },
        data: { purchase_order_item_id: 'poi-1' },
      });
      expect(result).toMatchObject({ id: 'po-1' });
    });

    it('rejects a reservation that is already linked to a purchase order item', async () => {
      tx.partsRequisition.findFirst.mockResolvedValue({
        id: 'requisition-1',
        status: PartsRequisitionStatus.DRAFT,
      });
      tx.partsReservation.findMany.mockResolvedValueOnce([
        {
          id: 'reservation-1',
          quantity: new Prisma.Decimal('1.5'),
          status: PartsReservationStatus.OPEN,
          kind: PartsReservationKind.REQUISITION,
          purchase_order_item_id: 'poi-existing',
          requisition_line: { requisition_id: 'requisition-1' },
          workshop_task_line_item: {
            catalog_item_id: 'catalog-1',
            workshop_task: { workshop_order: { site_id: siteId } },
          },
        },
      ]);
      tx.vendor.findFirst.mockResolvedValue({
        id: vendorId,
        name: 'Vendor',
        supportedBrands: [],
      });
      tx.catalogItem.findMany.mockResolvedValue([
        { id: 'catalog-1', brand_id: null, brand: null },
      ]);

      await expect(
        service.createPurchaseOrderForRequisition('requisition-1', {
          vendorId,
          items: [{ reservationId: 'reservation-1', unitCost: 10 }],
        }),
      ).rejects.toBeInstanceOf(ConflictException);

      expect(tx.purchaseOrder.create).not.toHaveBeenCalled();
    });
  });
});
