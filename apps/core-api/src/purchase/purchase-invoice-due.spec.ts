import { summarizePurchaseInvoices } from './purchase-invoice-due.js';

describe('summarizePurchaseInvoices (AUT-1531)', () => {
  // Monday 14 Dec 2026 noon UTC; Vienna day is 2026-12-14.
  const now = new Date('2026-12-14T12:00:00Z');
  const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
  const row = (
    total: string,
    due: string,
    payments: { amount: string; discount_amount?: string }[] = [],
  ) => ({
    total_amount: total,
    due_date: day(due),
    skonto_deadline: null as Date | null,
    payments: payments.map((p) => ({
      amount: p.amount,
      discount_amount: p.discount_amount ?? '0',
    })),
  });

  it('WHEN bills are open THEN open, overdue and due soon are summed on the open amount', () => {
    const result = summarizePurchaseInvoices(
      [
        row('763.20', '2026-12-13'),
        row('200.00', '2026-12-14', [{ amount: '50.00' }]),
        row('100.00', '2026-12-21'),
        row('500.00', '2026-12-22'),
      ],
      now,
    );
    expect(result.open).toEqual({ count: 4, amount: '1513.20' });
    expect(result.overdue).toEqual({ count: 1, amount: '763.20' });
    expect(result.due_soon).toEqual({ count: 2, amount: '250.00' });
    expect(result.pay_week).toEqual({ count: 3, amount: '1013.20' });
  });

  it('WHEN a bill is fully settled by payments THEN it is not counted', () => {
    const result = summarizePurchaseInvoices(
      [
        row('100.00', '2026-12-01', [
          { amount: '90.00', discount_amount: '10.00' },
        ]),
      ],
      now,
    );
    expect(result.open).toEqual({ count: 0, amount: '0.00' });
  });

  it('WHEN there are no bills THEN every bucket is zero', () => {
    expect(summarizePurchaseInvoices([], now)).toEqual({
      open: { count: 0, amount: '0.00' },
      overdue: { count: 0, amount: '0.00' },
      due_soon: { count: 0, amount: '0.00' },
      skonto: { count: 0, amount: '0.00' },
      pay_week: { count: 0, amount: '0.00' },
      held: { count: 0, amount: '0.00' },
    });
  });

  it('WHEN bills are held, in part or with a mark that ran out THEN held sums only what counts today and open stays (AUT-4911)', () => {
    const hold = (amount: string | null, until: string | null) => [
      {
        reason: 'WRONG_PRICE' as const,
        note: null,
        amount,
        hold_until: until ? day(until) : null,
      },
    ];
    const result = summarizePurchaseInvoices(
      [
        { ...row('1000.00', '2026-12-31'), holds: hold('200.00', null) },
        { ...row('300.00', '2026-12-31'), holds: hold(null, '2026-12-14') },
        { ...row('50.00', '2026-12-31'), holds: hold(null, '2026-12-13') },
      ],
      now,
    );
    expect(result.held).toEqual({ count: 2, amount: '500.00' });
    expect(result.open).toEqual({ count: 3, amount: '1350.00' });
  });

  it('WHEN a Skonto deadline falls into today to day +7 THEN the open amount is summed as skonto (AUT-2767)', () => {
    const skontoRow = (total: string, deadline: string | null) => ({
      ...row(total, '2027-01-31', [{ amount: '10.00' }]),
      skonto_deadline: deadline ? day(deadline) : null,
    });
    const result = summarizePurchaseInvoices(
      [
        skontoRow('100.00', '2026-12-13'),
        skontoRow('200.00', '2026-12-14'),
        skontoRow('300.00', '2026-12-21'),
        skontoRow('400.00', '2026-12-22'),
        skontoRow('500.00', null),
      ],
      now,
    );
    expect(result.skonto).toEqual({ count: 2, amount: '480.00' });
    // Due 2027 throughout, so "pay this week" holds only the two Skonto bills (AUT-2768).
    expect(result.pay_week).toEqual(result.skonto);
  });

  it('WHEN bills are overdue, due soon or lose Skonto soon THEN pay_week counts each once', () => {
    const result = summarizePurchaseInvoices(
      [
        row('10.00', '2026-12-01'),
        { ...row('20.00', '2026-12-21'), skonto_deadline: day('2026-12-15') },
        { ...row('40.00', '2027-01-30'), skonto_deadline: day('2026-12-16') },
        row('80.00', '2027-01-30'),
      ],
      now,
    );
    expect(result.pay_week).toEqual({ count: 3, amount: '70.00' });
  });

  it('WHEN the UTC day already rolled over but Vienna is still the day before THEN today is the Vienna day', () => {
    // 2026-12-14 23:30 UTC = 2026-12-15 00:30 Vienna
    const late = new Date('2026-12-14T23:30:00Z');
    const result = summarizePurchaseInvoices(
      [row('10.00', '2026-12-14')],
      late,
    );
    expect(result.overdue.count).toBe(1);
  });

  it('WHEN a due date carries a time of day on day +7 THEN it still counts as due soon', () => {
    const result = summarizePurchaseInvoices(
      [
        {
          ...row('10.00', '2026-12-21'),
          due_date: new Date('2026-12-21T10:00:00Z'),
        },
      ],
      now,
    );
    expect(result.due_soon.count).toBe(1);
  });
});
