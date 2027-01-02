import { describe, expect, it, vi } from 'vitest';
import { CostBearer, type Prisma } from '@prisma/client';
import { applyLoanerFeeCorrection } from './loaner-fee-correction.helpers.js';

const at = (day: number) => new Date(Date.UTC(2030, 0, day, 8));

function setup(options: { rate: number | null; billedLine?: boolean }) {
  const bookingUpdate = vi.fn().mockResolvedValue({ count: 1 });
  const lineUpdate = vi.fn().mockResolvedValue({ count: 1 });
  const taskUpdate = vi.fn().mockResolvedValue({ count: 1 });
  const tx = {
    workshopTask: { updateMany: taskUpdate },
    loanerBooking: { updateMany: bookingUpdate },
    workshopTaskLineItem: {
      findFirst: vi.fn().mockResolvedValue({
        id: 'line-1',
        quantity: 3,
        workshop_task_id: 'task-1',
        workshop_task: {
          workshop_order: { id: 'order-1', status: 'COMPLETED' },
        },
      }),
      updateMany: lineUpdate,
    },
    invoiceItem: {
      findMany: vi
        .fn()
        .mockResolvedValue(
          options.billedLine ? [{ workshop_task_line_item_id: 'line-1' }] : [],
        ),
    },
    // No invoice of the order's current billing round.
    workshopOrder: {
      findFirst: vi.fn().mockResolvedValue({ billing_round: 1 }),
    },
    invoice: { findMany: vi.fn().mockResolvedValue([]) },
  };
  return { tx, rate: options.rate, bookingUpdate, lineUpdate, taskUpdate };
}

/** A 3-day loan corrected to 1 day. */
function correct(
  { tx, rate }: ReturnType<typeof setup>,
  fee: { quantity: number; unit: number; lineId?: string },
) {
  return applyLoanerFeeCorrection(tx as unknown as Prisma.TransactionClient, {
    tenantId: 't-1',
    siteId: 's-1',
    booking: {
      id: 'b-1',
      loaner_vehicle_id: 'lv-1',
      fee_quantity_days: fee.quantity,
      fee_unit_price_cents: fee.unit,
      fee_cost_bearer: CostBearer.CUSTOMER,
      fee_line_item_id: fee.lineId ?? null,
      fee_sales_order_id: null,
      fee_waived_at: null,
      agreed_daily_rate_cents: rate,
    },
    before: { from: at(1), to: at(4) },
    after: { from: at(1), to: at(2) },
  });
}

describe('applyLoanerFeeCorrection (AUT-4628)', () => {
  it('shows the calculated price next to a typed amount when the car has a daily rate', async () => {
    const loan = setup({ rate: 3900 });
    const { bookingUpdate } = loan;
    await expect(
      correct(loan, { quantity: 1, unit: 10000 }),
    ).resolves.toMatchObject({
      outcome: 'MANUAL',
      oldCents: 10000,
      newCents: 3900,
    });
    expect(bookingUpdate).not.toHaveBeenCalled();
  });

  it('names no new price for a typed amount on a car without a daily rate', async () => {
    const loan = setup({ rate: null });
    const { bookingUpdate } = loan;
    await expect(correct(loan, { quantity: 1, unit: 10000 })).resolves.toEqual({
      outcome: 'MANUAL',
      oldDays: 3,
      newDays: 1,
      oldCents: 10000,
      newCents: null,
    });
    expect(bookingUpdate).not.toHaveBeenCalled();
  });

  it('keeps a line that is on an issued invoice of an earlier billing round', async () => {
    const loan = setup({
      rate: 3900,
      billedLine: true,
    });
    const { bookingUpdate, lineUpdate, taskUpdate } = loan;
    await expect(
      correct(loan, { quantity: 3, unit: 3900, lineId: 'line-1' }),
    ).resolves.toMatchObject({ outcome: 'BILLED', newCents: 3900 });
    expect(bookingUpdate).not.toHaveBeenCalled();
    expect(lineUpdate).not.toHaveBeenCalled();
    expect(taskUpdate).not.toHaveBeenCalled();
  });

  it('changes an open line together with the booking', async () => {
    const loan = setup({ rate: 3900 });
    const { lineUpdate, taskUpdate } = loan;
    await expect(
      correct(loan, { quantity: 3, unit: 3900, lineId: 'line-1' }),
    ).resolves.toMatchObject({ outcome: 'UPDATED' });
    expect(lineUpdate).toHaveBeenCalledWith({
      where: { tenant_id: 't-1', id: 'line-1' },
      data: { quantity: 1 },
    });
    // AUT-4693: an order screen that is still open must get a conflict.
    expect(taskUpdate).toHaveBeenCalledWith({
      where: { id: 'task-1', tenant_id: 't-1' },
      data: { line_items_version: { increment: 1 } },
    });
  });
});
