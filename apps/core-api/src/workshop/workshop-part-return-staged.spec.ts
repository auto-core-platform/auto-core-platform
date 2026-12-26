import { UnprocessableEntityException } from '@nestjs/common';
import {
  PartsReservationStatus,
  Prisma,
  TransactionType,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import { jest } from '@jest/globals';
import {
  returnStagedLineQuantity,
  WORKSHOP_PART_RETURN_QUANTITY_INVALID,
} from './workshop-part-return-staged.js';

describe('returnStagedLineQuantity (AUT-3125)', () => {
  const tx = {
    $queryRaw: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    storageLocation: {
      findFirst: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    },
    partsReservation: {
      findMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      updateMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      create: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    },
    inventoryStock: {
      findFirstOrThrow: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    },
    workshopTaskLineItem: {
      findMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
      updateMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    },
    workshopTask: {
      updateMany: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    },
  };
  const ledger = {
    recordTransactions: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    tx.$queryRaw.mockResolvedValue([]);
    tx.storageLocation.findFirst.mockResolvedValue({ id: 'bin-1' });
    tx.partsReservation.updateMany.mockResolvedValue({ count: 1 });
    tx.workshopTaskLineItem.updateMany.mockResolvedValue({ count: 1 });
    tx.workshopTaskLineItem.findMany.mockResolvedValue([]);
    tx.workshopTask.updateMany.mockResolvedValue({ count: 1 });
    ledger.recordTransactions.mockResolvedValue([]);
  });

  it('returns partial staged quantity to the bin, records ledger with partsReservationId, and reduces line qty', async () => {
    tx.partsReservation.findMany
      .mockResolvedValueOnce([
        {
          id: 'res-1',
          status: PartsReservationStatus.STAGED,
          quantity: new Prisma.Decimal(2),
          quantity_staged: new Prisma.Decimal(2),
          quantity_consumed: new Prisma.Decimal(0),
          quantity_returned: new Prisma.Decimal(0),
          tote_cost_basis: new Prisma.Decimal(15),
          purchase_order_item_id: null,
          detached_at: null,
          requisition_line: null,
        },
      ])
      .mockResolvedValueOnce([
        {
          status: PartsReservationStatus.STAGED,
          quantity: new Prisma.Decimal(2),
          quantity_staged: new Prisma.Decimal(1),
          quantity_consumed: new Prisma.Decimal(0),
          quantity_returned: new Prisma.Decimal(1),
        },
      ]);

    // AUT-644: the deposit of the part, read after the line took its new quantity.
    tx.workshopTaskLineItem.findMany.mockResolvedValue([
      {
        id: 'core-1',
        line_kind: 'CORE_CHARGE',
        tax_rate: new Prisma.Decimal(20),
        linked_line: {
          quantity: new Prisma.Decimal(1),
          tax_rate: new Prisma.Decimal(20),
        },
      },
    ]);

    const result = await returnStagedLineQuantity(tx as never, {
      tenantId: 'tenant-1',
      siteId: 'site-1',
      taskId: 'task-1',
      lineItemId: 'line-1',
      catalogItemId: 'cat-1',
      stagingLocationId: 'tote-1',
      lineQuantity: new Prisma.Decimal(2),
      lineStatus: WorkshopPartLineExecutionStatus.STAGED,
      returnLocationId: 'bin-1',
      quantity: 1,
      stillNeeded: false,
      ledger: ledger as never,
    });

    expect(result.returned.toNumber()).toBe(1);
    expect(result.remainingStaged.toNumber()).toBe(1);
    expect(ledger.recordTransactions).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          itemId: 'cat-1',
          locationId: 'tote-1',
          quantity: new Prisma.Decimal(-1),
          type: TransactionType.TRANSFER_OUT,
          partsReservationId: 'res-1',
        }),
        expect.objectContaining({
          itemId: 'cat-1',
          locationId: 'bin-1',
          quantity: new Prisma.Decimal(1),
          type: TransactionType.TRANSFER_IN,
          partsReservationId: 'res-1',
        }),
      ],
      tx,
    );
    expect(tx.partsReservation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: 'tenant-1', id: 'res-1' }),
        data: expect.objectContaining({
          quantity_returned: { increment: new Prisma.Decimal(1) },
          quantity_staged: { decrement: new Prisma.Decimal(1) },
          status: PartsReservationStatus.STAGED,
        }),
      }),
    );
    expect(tx.workshopTaskLineItem.updateMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', id: 'line-1' },
      data: {
        quantity: new Prisma.Decimal(1),
        part_execution_status: WorkshopPartLineExecutionStatus.STAGED,
      },
    });
    expect(tx.workshopTaskLineItem.updateMany).toHaveBeenCalledWith({
      where: { id: 'core-1', tenant_id: 'tenant-1' },
      data: expect.objectContaining({ quantity: new Prisma.Decimal(1) }),
    });
  });

  it('returns full staged quantity and cancels reservation and line when nothing is consumed', async () => {
    tx.partsReservation.findMany
      .mockResolvedValueOnce([
        {
          id: 'res-1',
          status: PartsReservationStatus.STAGED,
          quantity: new Prisma.Decimal(2),
          quantity_staged: new Prisma.Decimal(2),
          quantity_consumed: new Prisma.Decimal(0),
          quantity_returned: new Prisma.Decimal(0),
          tote_cost_basis: new Prisma.Decimal(15),
          purchase_order_item_id: null,
          detached_at: null,
          requisition_line: null,
        },
      ])
      .mockResolvedValueOnce([
        {
          status: PartsReservationStatus.CANCELLED,
          quantity: new Prisma.Decimal(2),
          quantity_staged: new Prisma.Decimal(0),
          quantity_consumed: new Prisma.Decimal(0),
          quantity_returned: new Prisma.Decimal(2),
        },
      ]);

    const result = await returnStagedLineQuantity(tx as never, {
      tenantId: 'tenant-1',
      siteId: 'site-1',
      taskId: 'task-1',
      lineItemId: 'line-1',
      catalogItemId: 'cat-1',
      stagingLocationId: 'tote-1',
      lineQuantity: new Prisma.Decimal(2),
      lineStatus: WorkshopPartLineExecutionStatus.STAGED,
      returnLocationId: 'bin-1',
      stillNeeded: false,
      ledger: ledger as never,
    });

    expect(result.returned.toNumber()).toBe(2);
    expect(result.remainingStaged.toNumber()).toBe(0);
    expect(tx.partsReservation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: PartsReservationStatus.CANCELLED,
        }),
      }),
    );
    expect(tx.workshopTaskLineItem.updateMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', id: 'line-1' },
      data: {
        quantity: new Prisma.Decimal(0),
        part_execution_status: WorkshopPartLineExecutionStatus.CANCELLED,
      },
    });
  });

  it('keeps the line and reserves the stock again when the appointment moved (AUT-4079)', async () => {
    tx.partsReservation.findMany
      .mockResolvedValueOnce([
        {
          id: 'res-1',
          status: PartsReservationStatus.STAGED,
          quantity: new Prisma.Decimal(2),
          quantity_staged: new Prisma.Decimal(2),
          quantity_consumed: new Prisma.Decimal(0),
          quantity_returned: new Prisma.Decimal(0),
          tote_cost_basis: null,
          purchase_order_item_id: null,
          detached_at: null,
          requisition_line: null,
        },
      ])
      .mockResolvedValueOnce([]);
    tx.inventoryStock.findFirstOrThrow.mockResolvedValue({ id: 'stock-1' });
    const atp = {
      reserveOnHand: jest.fn<(...args: unknown[]) => Promise<void>>(),
    };

    await returnStagedLineQuantity(tx as never, {
      tenantId: 'tenant-1',
      siteId: 'site-1',
      taskId: 'task-1',
      lineItemId: 'line-1',
      catalogItemId: 'cat-1',
      stagingLocationId: 'tote-1',
      lineQuantity: new Prisma.Decimal(2),
      lineStatus: WorkshopPartLineExecutionStatus.STAGED,
      returnLocationId: 'bin-1',
      stillNeeded: true,
      ledger: ledger as never,
      keepDemand: { atp: atp as never },
    });

    expect(atp.reserveOnHand).toHaveBeenCalledWith(
      { stockId: 'stock-1', quantity: new Prisma.Decimal(2), siteId: 'site-1' },
      tx,
    );
    expect(tx.partsReservation.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        status: PartsReservationStatus.OPEN,
        location_id: 'bin-1',
      }),
    });
    expect(tx.workshopTaskLineItem.updateMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', id: 'line-1' },
      data: {
        quantity: new Prisma.Decimal(2),
        part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
      },
    });
  });

  it('reserves nothing for a moved appointment when the part is not needed (AUT-4402)', async () => {
    const slice = {
      id: 'res-1',
      status: PartsReservationStatus.STAGED,
      quantity: new Prisma.Decimal(2),
      quantity_staged: new Prisma.Decimal(2),
      quantity_consumed: new Prisma.Decimal(0),
      quantity_returned: new Prisma.Decimal(0),
      tote_cost_basis: null,
      purchase_order_item_id: null,
      detached_at: null,
      requisition_line: null,
    };
    tx.partsReservation.findMany
      .mockResolvedValueOnce([slice])
      .mockResolvedValueOnce([]);
    const atp = {
      reserveOnHand: jest.fn<(...args: unknown[]) => Promise<void>>(),
    };

    await returnStagedLineQuantity(tx as never, {
      tenantId: 'tenant-1',
      siteId: 'site-1',
      taskId: 'task-1',
      lineItemId: 'line-1',
      catalogItemId: 'cat-1',
      stagingLocationId: 'tote-1',
      lineQuantity: new Prisma.Decimal(2),
      lineStatus: WorkshopPartLineExecutionStatus.STAGED,
      returnLocationId: 'bin-1',
      stillNeeded: false,
      ledger: ledger as never,
      keepDemand: { atp: atp as never },
    });

    expect(atp.reserveOnHand).not.toHaveBeenCalled();
    expect(tx.workshopTaskLineItem.updateMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', id: 'line-1' },
      data: {
        quantity: new Prisma.Decimal(0),
        part_execution_status: WorkshopPartLineExecutionStatus.CANCELLED,
      },
    });
  });

  it('rejects an inactive or foreign bin and books nothing', async () => {
    tx.storageLocation.findFirst.mockResolvedValue(null);
    tx.partsReservation.findMany.mockResolvedValueOnce([
      {
        id: 'res-1',
        status: PartsReservationStatus.STAGED,
        quantity: new Prisma.Decimal(2),
        quantity_staged: new Prisma.Decimal(2),
        quantity_consumed: new Prisma.Decimal(0),
        quantity_returned: new Prisma.Decimal(0),
        tote_cost_basis: null,
        purchase_order_item_id: null,
        detached_at: null,
        requisition_line: null,
      },
    ]);

    await expect(
      returnStagedLineQuantity(tx as never, {
        tenantId: 'tenant-1',
        siteId: 'site-1',
        taskId: 'task-1',
        lineItemId: 'line-1',
        catalogItemId: 'cat-1',
        stagingLocationId: 'tote-1',
        lineQuantity: new Prisma.Decimal(2),
        lineStatus: WorkshopPartLineExecutionStatus.STAGED,
        returnLocationId: 'missing-bin',
        stillNeeded: false,
        ledger: ledger as never,
      }),
    ).rejects.toMatchObject({
      constructor: UnprocessableEntityException,
      response: { code: 'PARTS_RETURN_LOCATION_UNAVAILABLE' },
    });
  });

  it('rejects with WORKSHOP_PART_RETURN_QUANTITY_INVALID when quantity exceeds staged', async () => {
    tx.partsReservation.findMany.mockResolvedValueOnce([
      {
        id: 'res-1',
        status: PartsReservationStatus.STAGED,
        quantity: new Prisma.Decimal(2),
        quantity_staged: new Prisma.Decimal(2),
        quantity_consumed: new Prisma.Decimal(0),
        quantity_returned: new Prisma.Decimal(0),
        tote_cost_basis: null,
        purchase_order_item_id: null,
        detached_at: null,
        requisition_line: null,
      },
    ]);

    await expect(
      returnStagedLineQuantity(tx as never, {
        tenantId: 'tenant-1',
        siteId: 'site-1',
        taskId: 'task-1',
        lineItemId: 'line-1',
        catalogItemId: 'cat-1',
        stagingLocationId: 'tote-1',
        lineQuantity: new Prisma.Decimal(2),
        lineStatus: WorkshopPartLineExecutionStatus.STAGED,
        returnLocationId: 'bin-1',
        quantity: 3,
        stillNeeded: false,
        ledger: ledger as never,
      }),
    ).rejects.toMatchObject({
      constructor: UnprocessableEntityException,
      response: { code: WORKSHOP_PART_RETURN_QUANTITY_INVALID },
    });
  });

  it('keeps a partially staged OPEN slice OPEN and its line in picking', async () => {
    const slice = {
      id: 'res-1',
      status: PartsReservationStatus.OPEN,
      quantity: new Prisma.Decimal(5),
      quantity_staged: new Prisma.Decimal(2),
      quantity_consumed: new Prisma.Decimal(0),
      quantity_returned: new Prisma.Decimal(0),
      tote_cost_basis: null,
      purchase_order_item_id: null,
      detached_at: null,
      requisition_line: null,
    };
    tx.partsReservation.findMany
      .mockResolvedValueOnce([slice])
      .mockResolvedValueOnce([
        {
          ...slice,
          quantity_staged: new Prisma.Decimal(1),
          quantity_returned: new Prisma.Decimal(1),
        },
      ]);

    await returnStagedLineQuantity(tx as never, {
      tenantId: 'tenant-1',
      siteId: 'site-1',
      taskId: 'task-1',
      lineItemId: 'line-1',
      catalogItemId: 'cat-1',
      stagingLocationId: 'tote-1',
      lineQuantity: new Prisma.Decimal(5),
      lineStatus: WorkshopPartLineExecutionStatus.PENDING_PICK,
      returnLocationId: 'bin-1',
      quantity: 1,
      stillNeeded: false,
      ledger: ledger as never,
    });

    expect(tx.partsReservation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: PartsReservationStatus.OPEN }),
      }),
    );
    expect(tx.workshopTaskLineItem.updateMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', id: 'line-1' },
      data: {
        quantity: new Prisma.Decimal(4),
        part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
      },
    });
  });

  it('marks a slice FULFILLED when the rest of it was already consumed', async () => {
    const slice = {
      id: 'res-1',
      status: PartsReservationStatus.STAGED,
      quantity: new Prisma.Decimal(2),
      quantity_staged: new Prisma.Decimal(1),
      quantity_consumed: new Prisma.Decimal(1),
      quantity_returned: new Prisma.Decimal(0),
      tote_cost_basis: null,
      purchase_order_item_id: null,
      detached_at: null,
      requisition_line: null,
    };
    tx.partsReservation.findMany
      .mockResolvedValueOnce([slice])
      .mockResolvedValueOnce([
        {
          ...slice,
          status: PartsReservationStatus.FULFILLED,
          quantity_staged: new Prisma.Decimal(0),
          quantity_returned: new Prisma.Decimal(1),
        },
      ]);

    await returnStagedLineQuantity(tx as never, {
      tenantId: 'tenant-1',
      siteId: 'site-1',
      taskId: 'task-1',
      lineItemId: 'line-1',
      catalogItemId: 'cat-1',
      stagingLocationId: 'tote-1',
      lineQuantity: new Prisma.Decimal(2),
      lineStatus: WorkshopPartLineExecutionStatus.STAGED,
      returnLocationId: 'bin-1',
      stillNeeded: false,
      ledger: ledger as never,
    });

    expect(tx.partsReservation.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: PartsReservationStatus.FULFILLED,
        }),
      }),
    );
    expect(tx.workshopTaskLineItem.updateMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', id: 'line-1' },
      data: {
        quantity: new Prisma.Decimal(1),
        part_execution_status: WorkshopPartLineExecutionStatus.CONSUMED,
      },
    });
  });

  it('leaves a raised line to be picked when the issued part does not cover it', async () => {
    const issued = {
      id: 'res-issued',
      status: PartsReservationStatus.FULFILLED,
      quantity: new Prisma.Decimal(1),
      quantity_staged: new Prisma.Decimal(0),
      quantity_consumed: new Prisma.Decimal(1),
      quantity_returned: new Prisma.Decimal(0),
    };
    const staged = {
      id: 'res-staged',
      status: PartsReservationStatus.STAGED,
      quantity: new Prisma.Decimal(2),
      quantity_staged: new Prisma.Decimal(2),
      quantity_consumed: new Prisma.Decimal(0),
      quantity_returned: new Prisma.Decimal(0),
      tote_cost_basis: null,
      purchase_order_item_id: null,
      detached_at: null,
      requisition_line: null,
    };
    tx.partsReservation.findMany
      .mockResolvedValueOnce([staged])
      .mockResolvedValueOnce([
        issued,
        {
          ...staged,
          status: PartsReservationStatus.CANCELLED,
          quantity_staged: new Prisma.Decimal(0),
          quantity_returned: new Prisma.Decimal(2),
        },
      ]);

    await returnStagedLineQuantity(tx as never, {
      tenantId: 'tenant-1',
      siteId: 'site-1',
      taskId: 'task-1',
      lineItemId: 'line-1',
      catalogItemId: 'cat-1',
      stagingLocationId: 'tote-1',
      lineQuantity: new Prisma.Decimal(5),
      lineStatus: WorkshopPartLineExecutionStatus.PENDING_PICK,
      returnLocationId: 'bin-1',
      stillNeeded: false,
      ledger: ledger as never,
    });

    expect(tx.workshopTaskLineItem.updateMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', id: 'line-1' },
      data: {
        quantity: new Prisma.Decimal(3),
        part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
      },
    });
  });

  it.each([
    ['part', 1, 1],
    ['full', 2, 0],
  ])(
    'keeps the line quantity and opens the demand again on a %s return of a still needed part',
    async (_kind, returned, stagedLeft) => {
      const slice = {
        id: 'res-1',
        status: PartsReservationStatus.STAGED,
        quantity: new Prisma.Decimal(2),
        quantity_staged: new Prisma.Decimal(2),
        quantity_consumed: new Prisma.Decimal(0),
        quantity_returned: new Prisma.Decimal(0),
        tote_cost_basis: null,
        purchase_order_item_id: null,
        detached_at: null,
        requisition_line: null,
      };
      tx.partsReservation.findMany
        .mockResolvedValueOnce([slice])
        .mockResolvedValueOnce([
          {
            ...slice,
            status:
              stagedLeft > 0
                ? PartsReservationStatus.STAGED
                : PartsReservationStatus.CANCELLED,
            quantity_staged: new Prisma.Decimal(stagedLeft),
            quantity_returned: new Prisma.Decimal(returned),
          },
        ]);

      const result = await returnStagedLineQuantity(tx as never, {
        tenantId: 'tenant-1',
        siteId: 'site-1',
        taskId: 'task-1',
        lineItemId: 'line-1',
        catalogItemId: 'cat-1',
        stagingLocationId: 'tote-1',
        lineQuantity: new Prisma.Decimal(2),
        lineStatus: WorkshopPartLineExecutionStatus.STAGED,
        returnLocationId: 'bin-1',
        quantity: returned,
        stillNeeded: true,
        ledger: ledger as never,
      });

      expect(result.lineQuantity.toNumber()).toBe(2);
      expect(tx.workshopTaskLineItem.updateMany).toHaveBeenCalledWith({
        where: { tenant_id: 'tenant-1', id: 'line-1' },
        data: {
          quantity: new Prisma.Decimal(2),
          part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
        },
      });
    },
  );
});
