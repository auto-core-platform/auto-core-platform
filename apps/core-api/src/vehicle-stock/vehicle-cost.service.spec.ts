import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import {
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  Prisma,
  VehicleCostCategory,
  VehicleLedgerEntryType,
} from '@prisma/client';
import { VehicleCostService } from './vehicle-cost.service.js';

describe('VehicleCostService (AUT-1706)', () => {
  const tenantId = 'tenant-1';
  let tx: {
    vehicle: { findFirst: Mock };
    vehicleLedgerEntry: { findFirst: Mock; findMany: Mock };
    $queryRaw: Mock;
  };
  let ledger: { append: Mock };
  let service: VehicleCostService;

  beforeEach(() => {
    tx = {
      vehicle: {
        findFirst: vi.fn().mockResolvedValue({ stock_status: 'IN_STOCK' }),
      },
      vehicleLedgerEntry: {
        findFirst: vi.fn(),
        findMany: vi.fn().mockResolvedValue([]),
      },
      $queryRaw: vi
        .fn()
        .mockResolvedValue([{ id: 'site-1', is_active: true }]),
    };
    ledger = { append: vi.fn().mockResolvedValue({ id: 'new-entry' }) };
    const prisma = {
      $transaction: vi.fn((fn: (t: unknown) => unknown) => fn(tx)),
    };
    service = new VehicleCostService(
      prisma as never,
      { getTenantId: vi.fn().mockResolvedValue(tenantId) } as never,
      { getSiteId: vi.fn().mockResolvedValue('site-1') } as never,
      ledger as never,
    );
  });

  it('books external cost as an ADJUSTMENT entry scoped to tenant and site', async () => {
    await service.create('veh-1', {
      amount: 350,
      category: VehicleCostCategory.REPAIR,
      supplier: ' Smart Repair GmbH ',
      documentReference: 'RE-1',
    });

    expect(tx.vehicle.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: tenantId,
          location: { site_id: 'site-1' },
        }),
      }),
    );
    expect(ledger.append).toHaveBeenCalledWith(
      expect.objectContaining({
        vehicleId: 'veh-1',
        entryType: VehicleLedgerEntryType.ADJUSTMENT,
        costCategory: VehicleCostCategory.REPAIR,
        supplier: 'Smart Repair GmbH',
        documentReference: 'RE-1',
      }),
      tx,
    );
    expect(ledger.append.mock.calls[0][0].amount.toString()).toBe('350');
  });

  it('answers 404 for a vehicle of another tenant or site', async () => {
    tx.vehicle.findFirst.mockResolvedValue(null);
    await expect(
      service.create('veh-x', { amount: 10, category: 'OTHER' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(ledger.append).not.toHaveBeenCalled();
  });

  it('refuses cost on a sold vehicle with a domain code', async () => {
    tx.vehicle.findFirst.mockResolvedValue({ stock_status: 'SOLD' });
    await expect(
      service.create('veh-1', { amount: 10, category: 'OTHER' }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(ledger.append).not.toHaveBeenCalled();
  });

  const soldCar = (status = 'INVOICED', siteId = 'site-1') => {
    tx.vehicle.findFirst.mockResolvedValue(null);
    tx.vehicleLedgerEntry.findFirst.mockResolvedValue({
      entry_type: 'SALE',
      createdAt: new Date(1000),
      vehicle_sale: { id: 'sale-1', status, site_id: siteId },
    });
  };
  const booked = () =>
    ledger.append.mock.calls.map(([row]) => [
      row.entryType,
      row.amount.toString(),
      row.vehicleSaleId,
      row.createdAt?.getTime(),
    ]);

  it('books a late cost of a sold car on the ledger and against its sale (AUT-3589)', async () => {
    soldCar();

    await service.create('veh-1', { amount: 250, category: 'PAINT' });

    // The site lock of the take-back comes before the sale is read.
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.vehicleLedgerEntry.findFirst.mock.invocationCallOrder[0],
    );
    expect(booked()).toEqual([
      ['ADJUSTMENT', '250', undefined, 1001],
      ['COST_OF_SALE_CORRECTION', '250', 'sale-1', 1001],
    ]);
  });

  it('books a supplier credit as a negative amount (AUT-3589)', async () => {
    await service.create('veh-1', {
      amount: 200,
      category: 'PAINT',
      kind: 'CREDIT',
    });

    expect(booked()).toEqual([['ADJUSTMENT', '-200', undefined, undefined]]);
  });

  it.each([
    ['the sale was taken back', 'REVERSED', 'site-1'],
    ['the sale belongs to another site', 'INVOICED', 'site-2'],
  ])('answers 404 for a late cost when %s', async (_case, status, siteId) => {
    soldCar(status, siteId);

    await expect(
      service.create('veh-1', { amount: 10, category: 'OTHER' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(ledger.append).not.toHaveBeenCalled();
  });

  it('cancels an entry with a negative ADJUSTMENT that links to it', async () => {
    tx.vehicleLedgerEntry.findFirst
      .mockResolvedValueOnce({
        id: 'e1',
        amount: new Prisma.Decimal('350.00'),
        cost_category: 'REPAIR',
        supplier: 'S',
        document_reference: null,
      })
      .mockResolvedValueOnce(null);

    await service.reverse('veh-1', 'e1');

    const input = ledger.append.mock.calls[0][0];
    expect(input.reversalOfId).toBe('e1');
    expect(input.amount.toString()).toBe('-350');
  });

  it('refuses to cancel a cost booked before the current purchase (AUT-3580)', async () => {
    tx.vehicleLedgerEntry.findFirst.mockResolvedValueOnce({
      id: 'e1',
      vehicle_id: 'veh-1',
      createdAt: new Date(1000),
      amount: new Prisma.Decimal(2400),
    });
    tx.vehicleLedgerEntry.findMany.mockResolvedValue([
      { vehicle_purchase_id: 'pu1', createdAt: new Date(0) },
      { vehicle_purchase_id: 'pu2', createdAt: new Date(2000) },
    ]);

    await expect(service.reverse('veh-1', 'e1')).rejects.toMatchObject({
      response: { code: 'VEHICLE_COST_EARLIER_PURCHASE' },
    });
    expect(ledger.append).not.toHaveBeenCalled();
  });

  it('answers 404 for an entry that is not a booked external cost', async () => {
    tx.vehicleLedgerEntry.findFirst.mockResolvedValueOnce(null);
    await expect(service.reverse('veh-1', 'e9')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('refuses a second cancellation with VEHICLE_COST_ALREADY_REVERSED', async () => {
    tx.vehicleLedgerEntry.findFirst
      .mockResolvedValueOnce({ id: 'e1', amount: new Prisma.Decimal(5) })
      .mockResolvedValueOnce({ id: 'rev' });

    await expect(service.reverse('veh-1', 'e1')).rejects.toMatchObject({
      response: { code: 'VEHICLE_COST_ALREADY_REVERSED' },
    });
    expect(ledger.append).not.toHaveBeenCalled();
  });

  it('maps a concurrent duplicate cancellation (unique violation) to the same conflict', async () => {
    tx.vehicleLedgerEntry.findFirst
      .mockResolvedValueOnce({ id: 'e1', amount: new Prisma.Decimal(5) })
      .mockResolvedValueOnce(null);
    ledger.append.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'x',
      }),
    );

    await expect(service.reverse('veh-1', 'e1')).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
});
