import { ConflictException } from '@nestjs/common';
import {
  Prisma,
  TransactionType,
  VehicleLedgerEntryType,
  WorkshopOrderPurpose,
} from '@prisma/client';
import type { VehicleLedgerEntry } from '@prisma/client';
import { VehicleLedgerService } from './vehicle-ledger.service.js';

describe('VehicleLedgerService', () => {
  it('adds stock preparation costs to the current stock cycle snapshot', async () => {
    const tx = {
      vehicle: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'vehicle-1',
          site_id: 'site-1',
          inventory_role: 'USED',
          stock_status: 'IN_STOCK',
          stock_received_at: new Date('2026-10-01T00:00:00Z'),
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      vehicleLedgerEntry: {
        create: jest.fn().mockResolvedValue({ id: 'entry-1' }),
      },
    } as unknown as Prisma.TransactionClient;
    const service = new VehicleLedgerService(
      {} as never,
      { validateTransactionDate: jest.fn() } as never,
      { getTenantId: jest.fn().mockResolvedValue('tenant-1') } as never,
    );

    await service.append(
      {
        vehicleId: 'vehicle-1',
        entryType: VehicleLedgerEntryType.WORKSHOP_COST,
        amount: new Prisma.Decimal('250.00'),
      },
      tx,
    );

    expect(tx.vehicle.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'vehicle-1',
        tenant_id: 'tenant-1',
        site_id: 'site-1',
        inventory_role: { in: ['USED', 'NEW', 'DEMO'] },
        stock_status: { not: null },
      },
      data: { stock_cost_basis: { increment: new Prisma.Decimal('250.00') } },
    });
  });

  it('adds preparation costs when an active legacy vehicle has no stock-in date', async () => {
    const tx = {
      vehicle: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'vehicle-1',
          site_id: 'site-1',
          inventory_role: 'USED',
          stock_status: 'IN_STOCK',
          stock_received_at: null,
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      vehicleLedgerEntry: {
        create: jest.fn().mockResolvedValue({ id: 'entry-1' }),
      },
    } as unknown as Prisma.TransactionClient;
    const service = new VehicleLedgerService(
      {} as never,
      { validateTransactionDate: jest.fn() } as never,
      { getTenantId: jest.fn().mockResolvedValue('tenant-1') } as never,
    );

    await service.append(
      {
        vehicleId: 'vehicle-1',
        entryType: VehicleLedgerEntryType.WORKSHOP_COST,
        amount: new Prisma.Decimal('250.00'),
      },
      tx,
    );

    expect(tx.vehicle.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'vehicle-1',
        tenant_id: 'tenant-1',
        site_id: 'site-1',
        inventory_role: { in: ['USED', 'NEW', 'DEMO'] },
        stock_status: { not: null },
      },
      data: { stock_cost_basis: { increment: new Prisma.Decimal('250.00') } },
    });
  });

  it('rejects STOCK_PREP when consumption cost basis is null before posting', async () => {
    const tx = {
      workshopOrder: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'order-1',
          vehicle_id: 'vehicle-1',
          purpose: WorkshopOrderPurpose.STOCK_PREP,
          vehicle: { reserved_for_customer_id: null },
          tasks: [{ line_items: [] }],
        }),
      },
      vehicleLedgerEntry: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      inventoryTransaction: {
        findMany: jest.fn().mockResolvedValue([
          {
            quantity: new Prisma.Decimal('-1.5'),
            cost_basis: null,
            type: TransactionType.WORKSHOP_CONSUMPTION,
            parts_reservation: {
              workshop_task_line_item: { description: 'Brake pads' },
            },
          },
        ]),
      },
      vehicle: {
        updateMany: jest.fn(),
      },
    } as unknown as Prisma.TransactionClient;
    const service = new VehicleLedgerService(
      {} as never,
      {} as never,
      { getTenantId: jest.fn() } as never,
    );
    const appended = {} as VehicleLedgerEntry;
    const append = jest.spyOn(service, 'append').mockResolvedValue(appended);

    await expect(
      service.completeStockPrep(tx, 'tenant-1', 'order-1', 'site-1'),
    ).rejects.toMatchObject({
      constructor: ConflictException,
      response: {
        code: 'WORKSHOP_STOCK_PREP_PART_COST_MISSING',
        lines: 'Brake pads',
      },
    });

    expect(append).not.toHaveBeenCalled();
    expect(tx.vehicleLedgerEntry.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          entry_type: { in: ['WORKSHOP_COST', 'ADJUSTMENT'] },
        }),
      }),
    );
    expect(tx.vehicle.updateMany).not.toHaveBeenCalled();
  });

  it('AUT-4413: posts labor plus parts and takes the category default for a line without a rate', async () => {
    const tx = {
      workshopOrder: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'order-1',
          vehicle_id: 'vehicle-1',
          purpose: WorkshopOrderPurpose.STOCK_PREP,
          vehicle: { reserved_for_customer_id: null },
          tasks: [
            {
              line_items: [
                {
                  id: 'line-1',
                  type: 'LABOR',
                  description: 'Brakes',
                  quantity: new Prisma.Decimal(2),
                  actual_hours: null,
                  internal_cost_rate: null,
                  labor_operation_id: null,
                  labor_category_id: 'category-1',
                },
              ],
            },
          ],
        }),
      },
      vehicleLedgerEntry: { findFirst: jest.fn().mockResolvedValue(null) },
      inventoryTransaction: {
        findMany: jest.fn().mockResolvedValue([
          {
            quantity: new Prisma.Decimal('-2'),
            cost_basis: new Prisma.Decimal('15'),
          },
        ]),
      },
      laborOperation: { findMany: jest.fn().mockResolvedValue([]) },
      catalogProviderSettings: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
      laborCategory: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'category-1',
            default_internal_cost_rate: new Prisma.Decimal('40'),
          },
        ]),
      },
      workshopTaskLineItem: { updateMany: jest.fn() },
      vehicle: { updateMany: jest.fn() },
    } as unknown as Prisma.TransactionClient;
    const service = new VehicleLedgerService(
      {} as never,
      {} as never,
      {} as never,
    );
    const appended = {} as VehicleLedgerEntry;
    const append = jest.spyOn(service, 'append').mockResolvedValue(appended);

    await service.completeStockPrep(tx, 'tenant-1', 'order-1', 'site-1');

    expect(append).toHaveBeenCalledWith(
      expect.objectContaining({ amount: new Prisma.Decimal('110') }),
      tx,
    );
    expect(tx.workshopTaskLineItem.updateMany).toHaveBeenCalledWith({
      where: { id: 'line-1', tenant_id: 'tenant-1' },
      data: { internal_cost_rate: new Prisma.Decimal('40') },
    });
  });

  describe('fee lines of a preparation order (AUT-4682)', () => {
    const fee = (over: Record<string, unknown> = {}) => ({
      id: 'line-1',
      type: 'FEE',
      description: 'Paint job',
      quantity: new Prisma.Decimal(1),
      part_execution_status: null,
      deduction_reason: null,
      line_kind: null,
      stock_prep_cost: null,
      cost_price_est: null,
      catalog_item: null,
      ...over,
    });

    const booked = { id: 'entry-1' } as VehicleLedgerEntry;

    function setup(lines: object[]) {
      const tx = {
        workshopOrder: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'order-1',
            vehicle_id: 'vehicle-1',
            purpose: WorkshopOrderPurpose.STOCK_PREP,
            vehicle: { reserved_for_customer_id: null },
            tasks: [{ line_items: lines }],
          }),
        },
        vehicleLedgerEntry: { findFirst: jest.fn().mockResolvedValue(null) },
        inventoryTransaction: { findMany: jest.fn().mockResolvedValue([]) },
        vehicle: { updateMany: jest.fn() },
      } as unknown as Prisma.TransactionClient;
      const service = new VehicleLedgerService(
        {} as never,
        {} as never,
        {} as never,
      );
      const append = jest
        .spyOn(service, 'append')
        .mockResolvedValue(booked);
      const complete = () =>
        service.completeStockPrep(tx, 'tenant-1', 'order-1', 'site-1');
      return { append, complete };
    }

    it('books each fee line as external cost with its text', async () => {
      const { append, complete } = setup([
        fee({ stock_prep_cost: new Prisma.Decimal(600) }),
      ]);
      await complete();
      expect(append).toHaveBeenCalledTimes(1);
      expect(append.mock.calls[0][0]).toMatchObject({
        entryType: VehicleLedgerEntryType.ADJUSTMENT,
        costCategory: 'OTHER',
        amount: new Prisma.Decimal(600),
        notes: 'Paint job',
        workshopOrderId: 'order-1',
      });
    });

    it('refuses with the line names while a fee line has no cost, also for a purchase price of 0', async () => {
      const { append, complete } = setup([
        fee(),
        fee({
          id: 'line-2',
          description: 'Inspection fee',
          cost_price_est: new Prisma.Decimal(0),
        }),
      ]);
      await expect(complete()).rejects.toMatchObject({
        response: {
          code: 'WORKSHOP_STOCK_PREP_FEE_COST_MISSING',
          lines: 'Paint job, Inspection fee',
        },
      });
      expect(append).not.toHaveBeenCalled();
    });

    it('books nothing for a confirmed 0.00', async () => {
      const { append, complete } = setup([
        fee({ stock_prep_cost: new Prisma.Decimal(0) }),
      ]);
      await complete();
      expect(append).not.toHaveBeenCalled();
    });

    it('takes the purchase price times the quantity when the line has one', async () => {
      const { append, complete } = setup([
        fee({
          quantity: new Prisma.Decimal(2),
          catalog_item: { cost_price: new Prisma.Decimal('12.50') },
        }),
      ]);
      await complete();
      expect(append.mock.calls[0][0].amount).toEqual(new Prisma.Decimal(25));
    });

    it('does not ask for deductions, core charges or deposits', async () => {
      const { append, complete } = setup([
        fee({ deduction_reason: 'Goodwill' }),
        fee({ id: 'line-2', line_kind: 'CORE_CHARGE' }),
      ]);
      await complete();
      expect(append).not.toHaveBeenCalled();
    });
  });
});
