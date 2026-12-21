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
  WORKSHOP_PART_RETURN_LOCATION_UNAVAILABLE,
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
    },
    workshopTaskLineItem: {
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

    const result = await returnStagedLineQuantity(tx as never, {
      tenantId: 'tenant-1',
      siteId: 'site-1',
      taskId: 'task-1',
      lineItemId: 'line-1',
      catalogItemId: 'cat-1',
      stagingLocationId: 'tote-1',
      lineQuantity: new Prisma.Decimal(2),
      returnLocationId: 'bin-1',
      quantity: 1,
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
      returnLocationId: 'bin-1',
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

  it('rejects with WORKSHOP_PART_RETURN_LOCATION_UNAVAILABLE when bin is invalid', async () => {
    tx.storageLocation.findFirst.mockResolvedValue(null);

    await expect(
      returnStagedLineQuantity(tx as never, {
        tenantId: 'tenant-1',
        siteId: 'site-1',
        taskId: 'task-1',
        lineItemId: 'line-1',
        catalogItemId: 'cat-1',
        stagingLocationId: 'tote-1',
        lineQuantity: new Prisma.Decimal(2),
        returnLocationId: 'missing-bin',
        ledger: ledger as never,
      }),
    ).rejects.toMatchObject({
      constructor: UnprocessableEntityException,
      response: { code: WORKSHOP_PART_RETURN_LOCATION_UNAVAILABLE },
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
        returnLocationId: 'bin-1',
        quantity: 3,
        ledger: ledger as never,
      }),
    ).rejects.toMatchObject({
      constructor: UnprocessableEntityException,
      response: { code: WORKSHOP_PART_RETURN_QUANTITY_INVALID },
    });
  });
});
