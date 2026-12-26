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
    fee_cost_bearer: CostBearer.CUSTOMER,
    fee_sales_order_id: 'so-old',
    fee_sales_order: { id: 'so-old', status: orderStatus },
  };
}

function setup(
  orderStatus: SalesOrderStatus,
  country = 'AT',
  feeGroupRate?: number,
) {
  const feeGroup = {
    id: 1,
    name: 'Leihwagen',
    is_active: true,
    tax_rate: new Prisma.Decimal(feeGroupRate ?? 0),
  };
  const prisma = {
    site: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ legal_entity: { country_iso: country } }),
    },
    financeSettings: {
      findFirst: jest.fn().mockResolvedValue(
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
    revenueGroup: { findMany: jest.fn().mockResolvedValue([feeGroup]) },
    loanerBooking: {
      findFirst: jest.fn().mockResolvedValue(openBooking(orderStatus)),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const salesOrders = {
    create: jest.fn().mockResolvedValue({ id: 'so-new' }),
    createInvoiceFromOrder: jest.fn().mockResolvedValue({ id: 'inv-1' }),
  };
  const service = new LoanerFeesService(
    prisma as never,
    { getTenantId: () => Promise.resolve('t-1') } as never,
    { getSiteId: () => Promise.resolve('s-1') } as never,
    { assertWriteAccess: jest.fn() } as never,
    salesOrders as never,
  );
  return { service, salesOrders };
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
