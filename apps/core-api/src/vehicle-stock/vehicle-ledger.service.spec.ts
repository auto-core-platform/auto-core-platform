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
          entry_type: VehicleLedgerEntryType.WORKSHOP_COST,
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
});
