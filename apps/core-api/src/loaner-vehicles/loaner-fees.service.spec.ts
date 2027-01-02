import { describe, expect, it, vi } from 'vitest';
import { CostBearer, Prisma, SalesOrderStatus } from '@prisma/client';
import { computeStandardInvoiceTotals } from '../invoices/invoice-snapshot-v2.js';
import { loanerFeeGrossUnitPrices } from '../sales/helpers/sales-order-loaner-fee.helpers.js';
import { LoanerFeesService } from './loaner-fees.service.js';

function openBooking(orderStatus: SalesOrderStatus) {
  return {
    id: 'b-1',
    customer_id: 'c-1',
    planned_from: new Date('2026-10-10T08:00:00.000Z'),
    planned_to: new Date('2026-10-12T08:00:00.000Z'),
    handed_over_at: new Date('2026-10-10T09:00:00.000Z'),
    returned_at: new Date('2026-10-12T09:00:00.000Z'),
    loaner_vehicle: { display_name: 'Pool Golf', site_id: 's-1' },
    fee_quantity_days: 2,
    fee_unit_price_cents: 3900,
    fee_cost_bearer: CostBearer.CUSTOMER as CostBearer,
    fee_sales_order_id: 'so-old',
    fee_sales_order: { id: 'so-old', status: orderStatus },
    charges: [] as Array<Record<string, unknown>>,
  };
}

function setup(
  orderStatus: SalesOrderStatus,
  country = 'AT',
  feeGroupRate?: number,
  booking = openBooking(orderStatus),
  rentalOpen = true,
) {
  const feeGroup = {
    id: 1,
    name: 'Leihwagen',
    is_active: true,
    tax_rate: new Prisma.Decimal(feeGroupRate ?? 0),
  };
  const prisma = {
    site: {
      findFirst: vi
        .fn()
        .mockResolvedValue({ legal_entity: { country_iso: country } }),
    },
    financeSettings: {
      findFirst: vi.fn().mockResolvedValue(
        feeGroupRate === undefined
          ? null
          : {
              default_revenue_group_labor_id: null,
              default_revenue_group_fee_id: feeGroup.id,
              default_revenue_group_vehicle_margin_id: null,
              default_revenue_group_manual_id: null,
            },
      ),
    },
    revenueGroup: { findMany: vi.fn().mockResolvedValue([feeGroup]) },
    loanerBooking: {
      findFirst: vi.fn().mockResolvedValue(booking),
      findMany: vi
        .fn()
        .mockResolvedValue(rentalOpen ? [{ id: booking.id }] : []),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    loanerCharge: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    invoiceItem: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    $transaction: vi.fn(),
  };
  prisma.$transaction.mockImplementation(
    (run: (tx: typeof prisma) => Promise<unknown>) => run(prisma),
  );
  prisma.revenueGroup = {
    ...prisma.revenueGroup,
    findFirst: vi.fn().mockResolvedValue({ id: 7, name: 'Nicht steuerbar' }),
  } as never;
  const salesOrders = {
    create: vi.fn().mockResolvedValue({ id: 'so-new' }),
    createInvoiceFromOrder: vi.fn().mockResolvedValue({ id: 'inv-1' }),
  };
  const service = new LoanerFeesService(
    prisma as never,
    { getTenantId: () => Promise.resolve('t-1') } as never,
    { getSiteId: () => Promise.resolve('s-1') } as never,
    { assertWriteAccess: vi.fn() } as never,
    salesOrders as never,
  );
  return { service, salesOrders, prisma };
}

describe('LoanerFeesService.createInvoice', () => {
  it.each([
    [SalesOrderStatus.DRAFT, 'so-old', 0],
    [SalesOrderStatus.CANCELLED, 'so-new', 1],
  ])(
    'with a %s order left on the loan invoices %s',
    async (status, invoiced, created) => {
      const { service, salesOrders } = setup(status);

      await expect(service.createInvoice('b-1')).resolves.toEqual({
        invoiceId: 'inv-1',
      });

      expect(salesOrders.create).toHaveBeenCalledTimes(created);
      expect(salesOrders.createInvoiceFromOrder).toHaveBeenCalledWith(
        invoiced,
        expect.stringContaining('loaner fee'),
      );
    },
  );

  // The order stores net at the legal entity's rate; the draft must still charge the listed 2 x 39.00.
  it.each([
    ['at an AT company', 'AT', undefined, 20, 32.5],
    ['at a DE company', 'DE', undefined, 19, 32.77],
    ['with a 10 % fee revenue group', 'AT', 10, 10, 35.45],
    ['with a fee group rate Germany lacks', 'DE', 20, 19, 32.77],
  ])(
    '%s charges the listed amount (AUT-3985)',
    async (_case, country, feeGroupRate, taxRate, netPrice) => {
      const { service, salesOrders } = setup(
        SalesOrderStatus.CANCELLED,
        country,
        feeGroupRate,
      );

      await service.createInvoice('b-1');

      const [line] = salesOrders.create.mock.calls[0][0].items;
      expect(line).toMatchObject({ unit_price: netPrice, tax_rate: taxRate });
      const stored = {
        unit_price: new Prisma.Decimal(line.unit_price),
        tax_rate: new Prisma.Decimal(line.tax_rate),
      };
      const [grossUnitPrice] = loanerFeeGrossUnitPrices([stored], 3900);
      const totals = computeStandardInvoiceTotals([
        {
          id: 'line',
          quantity: new Prisma.Decimal(line.quantity),
          unitPrice: stored.unit_price,
          grossUnitPrice,
          taxRate: stored.tax_rate,
          lineDiscountType: null,
          lineDiscountValue: null,
        },
      ]);
      expect(Number(totals.totalGross)).toBe(78);
    },
  );
});

const fine = {
  id: 'ch-1',
  description: 'Weiterverrechnete Strafe (nicht steuerbar, Schadenersatz)',
  amount_cents: 3600,
  tax_type: 'NON_TAXABLE',
  tax_rate: new Prisma.Decimal(0),
  revenue_group_name: 'Nicht steuerbar',
  fee_sales_order_id: null,
  fee_sales_order: null,
};

describe('LoanerFeesService.createInvoice with further charges (AUT-3993)', () => {
  it('bills each charge as its own line and books a fine on the non-taxable account', async () => {
    const booking = {
      ...openBooking(SalesOrderStatus.CANCELLED),
      charges: [fine],
    };
    const { service, salesOrders, prisma } = setup(
      SalesOrderStatus.CANCELLED,
      'AT',
      undefined,
      booking,
    );

    await service.createInvoice('b-1');

    expect(salesOrders.create.mock.calls[0][0].items).toEqual([
      expect.objectContaining({ unit_price: 32.5, tax_rate: 20 }),
      {
        description: fine.description,
        quantity: 1,
        unit_price: 36,
        tax_rate: 0,
      },
    ]);
    expect(prisma.loanerCharge.updateMany).toHaveBeenCalledWith({
      where: {
        tenant_id: 't-1',
        id: 'ch-1',
        fee_sales_order_id: null,
        waived_at: null,
      },
      data: { fee_sales_order_id: 'so-new' },
    });
    expect(prisma.invoiceItem.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        tenant_id: 't-1',
        invoice_id: 'inv-1',
        description: fine.description,
      }) as unknown,
      data: {
        tax_reason: 'Schadenersatz',
        revenue_group_id: 7,
        revenue_group_name: 'Nicht steuerbar',
      },
    });
  });

  it('bills only the charge when the days are already billed', async () => {
    const booking = {
      ...openBooking(SalesOrderStatus.CANCELLED),
      charges: [fine],
    };
    const { service, salesOrders } = setup(
      SalesOrderStatus.CANCELLED,
      'AT',
      undefined,
      booking,
      false,
    );

    await service.createInvoice('b-1');

    expect(salesOrders.create.mock.calls[0][0].items).toHaveLength(1);
  });
});

describe('LoanerFeesService open charges (AUT-3993)', () => {
  const listed = () => ({
    ...openBooking(SalesOrderStatus.CANCELLED),
    status: 'RETURNED',
    loaner_vehicle: { id: 'lv-1', display_name: 'Pool Golf', site_id: 's-1' },
    charges: [fine],
  });

  it.each([
    ['the days and the charge', true, 2 * 3900 + 3600],
    ['only the charge once the days are billed', false, 3600],
  ])('lists %s as the open amount', async (_case, rentalOpen, cents) => {
    const booking = listed();
    const { service, prisma } = setup(
      SalesOrderStatus.CANCELLED,
      'AT',
      undefined,
      booking,
      rentalOpen,
    );
    prisma.loanerBooking.findMany.mockImplementation(
      ({ select }: { select?: unknown }) =>
        Promise.resolve(
          select ? (rentalOpen ? [{ id: booking.id }] : []) : [booking],
        ),
    );
    Object.assign(service, {
      authorization: { assertReadAccess: vi.fn() },
      tenantContext: {
        getTenantId: () => Promise.resolve('t-1'),
        getAuthenticatedUser: () => ({ role: 'ADMIN' }),
      },
    });

    const { data } = await service.listOpen();

    expect(data[0]).toMatchObject({
      amountCents: cents,
      costBearer: 'CUSTOMER',
    });
  });

  it.each([
    ['goodwill days with a charge', 'GOODWILL', [fine], true, 2 * 3900],
    ['warranty days with a charge', 'WARRANTY', [fine], true, 2 * 3900],
    ['goodwill days alone', 'GOODWILL', [], false, 2 * 3900],
    ['customer days alone', 'CUSTOMER', [], true, undefined],
  ] as const)(
    'says whether %s can be invoiced',
    async (_case, bearer, charges, billable, house) => {
      const booking = {
        ...listed(),
        fee_cost_bearer: bearer,
        charges: [...charges],
      };
      const { service, prisma } = setup(
        SalesOrderStatus.CANCELLED,
        'AT',
        undefined,
        booking,
      );
      prisma.loanerBooking.findMany.mockImplementation(
        ({ select }: { select?: unknown }) =>
          Promise.resolve(select ? [{ id: booking.id }] : [booking]),
      );
      Object.assign(service, {
        authorization: { assertReadAccess: vi.fn() },
        tenantContext: {
          getTenantId: () => Promise.resolve('t-1'),
          getAuthenticatedUser: () => ({ role: 'ADMIN' }),
        },
      });

      const { data } = await service.listOpen();

      expect(data[0].customerBillable).toBe(billable);
      expect(data[0].houseAmountCents).toBe(house);
    },
  );

  it('waives the days and every open charge together', async () => {
    const booking = listed();
    const { service, prisma, salesOrders } = setup(
      SalesOrderStatus.CANCELLED,
      'AT',
      undefined,
      booking,
    );
    Object.assign(prisma, {
      $transaction: (writes: Promise<unknown>[]) => Promise.all(writes),
    });
    Object.assign(salesOrders, { remove: vi.fn() });

    await expect(service.waive('b-1', 'Kulanz')).resolves.toEqual({
      id: 'b-1',
    });

    expect(prisma.loanerCharge.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        tenant_id: 't-1',
        booking_id: 'b-1',
        waived_at: null,
      }) as unknown,
      data: expect.objectContaining({ waived_reason: 'Kulanz' }) as unknown,
    });
  });
});
