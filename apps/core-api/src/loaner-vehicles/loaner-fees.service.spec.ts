import { CostBearer, SalesOrderStatus } from '@prisma/client';
import { LoanerFeesService } from './loaner-fees.service.js';

function openBooking(orderStatus: SalesOrderStatus) {
  return {
    id: 'b-1',
    customer_id: 'c-1',
    planned_from: new Date('2026-10-10T08:00:00.000Z'),
    planned_to: new Date('2026-10-12T08:00:00.000Z'),
    handed_over_at: new Date('2026-10-10T09:00:00.000Z'),
    returned_at: new Date('2026-10-12T09:00:00.000Z'),
    loaner_vehicle: { display_name: 'Pool Golf' },
    fee_quantity_days: 2,
    fee_unit_price_cents: 3900,
    fee_cost_bearer: CostBearer.CUSTOMER,
    fee_sales_order_id: 'so-old',
    fee_sales_order: { id: 'so-old', status: orderStatus },
  };
}

function setup(orderStatus: SalesOrderStatus) {
  const prisma = {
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
      expect(salesOrders.createInvoiceFromOrder).toHaveBeenCalledWith(invoiced);
    },
  );
});
