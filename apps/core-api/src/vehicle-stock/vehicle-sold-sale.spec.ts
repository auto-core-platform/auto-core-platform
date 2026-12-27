import {
  Prisma,
  VehicleLedgerEntryType,
  VehicleSaleStatus,
} from '@prisma/client';
import { jest } from '@jest/globals';
import type { PrismaService } from '../prisma/prisma.service.js';
import { omitVehicleCost } from './vehicle-cost-visibility.js';
import { findSoldSale } from './vehicle-sold-sale.js';

const soldCar = {
  id: 'vehicle-1',
  inventory_role: 'CUSTOMER' as const,
  stock_status: null,
  sales: [
    { id: 'sale-reversed', status: VehicleSaleStatus.REVERSED },
    { id: 'sale-1', status: VehicleSaleStatus.INVOICED },
  ],
  ledger_entries: [] as {
    entry_type: VehicleLedgerEntryType;
    vehicle_sale_id: string;
    amount: Prisma.Decimal;
  }[],
};

const correction = (saleId: string, amount: number) => ({
  entry_type: VehicleLedgerEntryType.COST_OF_SALE_CORRECTION,
  vehicle_sale_id: saleId,
  amount: new Prisma.Decimal(amount),
});

const saleRow = {
  id: 'sale-1',
  sale_number: 'VS-1',
  sale_price: new Prisma.Decimal('24000'),
  days_to_sell_snapshot: 41,
  cost_basis_snapshot: new Prisma.Decimal('15000'),
  customer: { company_name: null, first_name: 'Susi', last_name: 'Sorglos' },
  invoice: {
    id: 'inv-1',
    invoice_number: 'RE-1',
    date: new Date('2026-01-20T10:00:00.000Z'),
    total_net: new Prisma.Decimal('20000'),
    non_revenue_total: null,
  },
};

function setup(row: unknown = saleRow) {
  const findFirst = jest.fn<() => Promise<unknown>>().mockResolvedValue(row);
  const prisma = {
    vehicleSale: { findFirst },
  } as unknown as PrismaService;
  return { prisma, findFirst };
}

const scope = { tenantId: 'tenant-1', siteId: 'site-1', vehicle: soldCar };

describe('findSoldSale (AUT-3598)', () => {
  it('returns date, buyer, invoice, price, days and gross margin of the invoiced sale', async () => {
    const { prisma, findFirst } = setup();

    await expect(findSoldSale(prisma, scope)).resolves.toEqual({
      id: 'sale-1',
      sale_number: 'VS-1',
      sold_on: '2026-01-20T10:00:00.000Z',
      buyer_name: 'Susi Sorglos',
      sale_price: '24000.00',
      days_to_sell: 41,
      cost_basis_snapshot: '15000.00',
      gross_margin_eur: '5000.00',
      invoice: { id: 'inv-1', invoice_number: 'RE-1' },
    });
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'sale-1', tenant_id: 'tenant-1', site_id: 'site-1' },
      }),
    );
  });

  it('counts late cost and credits of this sale in cost and gross margin', async () => {
    const { prisma } = setup();
    const ledger_entries = [
      correction('sale-1', 300),
      correction('sale-1', -100),
      correction('sale-reversed', 999),
    ];

    await expect(
      findSoldSale(prisma, {
        ...scope,
        vehicle: { ...soldCar, ledger_entries },
      }),
    ).resolves.toMatchObject({
      cost_basis_snapshot: '15200.00',
      gross_margin_eur: '4800.00',
    });
  });

  it('keeps cost and gross margin from callers without the cost permission', async () => {
    const { prisma } = setup();

    const result = omitVehicleCost(await findSoldSale(prisma, scope));

    expect(result).not.toHaveProperty('cost_basis_snapshot');
    expect(result).not.toHaveProperty('gross_margin_eur');
    expect(result).toHaveProperty('sale_price', '24000.00');
  });

  it.each([
    [
      'the car is stock again',
      {
        ...soldCar,
        inventory_role: 'USED' as const,
        stock_status: 'IN_STOCK' as const,
      },
    ],
    [
      'no sale is invoiced',
      { ...soldCar, sales: [{ id: 's', status: VehicleSaleStatus.DRAFT }] },
    ],
  ])('returns null without a lookup when %s', async (_case, vehicle) => {
    const { prisma, findFirst } = setup();

    await expect(
      findSoldSale(prisma, { ...scope, vehicle }),
    ).resolves.toBeNull();
    expect(findFirst).not.toHaveBeenCalled();
  });
});
