import { describe, expect, it } from 'vitest';
import { CustomerType, LegalEntityCountry, Prisma } from '@prisma/client';
import { viennaToday } from '../../receivables/receivables-bucket.js';
import {
  evaluateInvoices,
  groupNotices,
  type ProposalContext,
  type ProposalInvoiceRow,
} from './dunning-proposal.build.js';
import type { ProposalLevelConfig } from './dunning-proposal.rules.js';

const dec = (value: number) => new Prisma.Decimal(value);

function level(
  index: number,
  daysAfterDue: number,
  extra: Partial<ProposalLevelConfig> = {},
): ProposalLevelConfig {
  return {
    level: index,
    days_after_due: daysAfterDue,
    min_amount: dec(0),
    fee_amount_private: null,
    postage_amount_private: null,
    consumer_fee_agb_confirmed: false,
    ...extra,
  };
}

const LEVELS = [level(0, 7), level(1, 21), level(2, 35)];

const ctx = (
  today: string,
  extra: Partial<ProposalContext> = {},
): ProposalContext => ({
  today,
  levels: LEVELS,
  flatFeeEnabled: true,
  countryIso: LegalEntityCountry.AT,
  ...extra,
});

function invoice(
  id: string,
  dueDay: string | null,
  extra: Partial<ProposalInvoiceRow> = {},
): ProposalInvoiceRow {
  return {
    id,
    invoice_number: `RE-${id}`,
    customer_id: 'c1',
    date_day: new Date('2026-01-01T00:00:00.000Z'),
    due_date: dueDay ? new Date(`${dueDay}T10:00:00.000Z`) : null,
    currency: 'EUR',
    total_gross: dec(120),
    credit_notes: [],
    payments: [],
    customer: { type: CustomerType.COMPANY, dunning_block: null },
    dunning_state: null,
    ...extra,
  };
}

const proposed = (rows: ProposalInvoiceRow[], context: ProposalContext) =>
  evaluateInvoices(rows, context).positions.map((entry) => entry.position);

describe('dunning proposal build', () => {
  describe('Vienna day boundary', () => {
    // 2026-06-29 23:30 and 2026-06-30 00:30 Vienna (CEST, UTC+2).
    const before = viennaToday(new Date('2026-06-29T21:30:00.000Z'));
    const after = viennaToday(new Date('2026-06-29T22:30:00.000Z'));
    const due = '2026-06-09';

    it('evaluates the level threshold on the Vienna day', () => {
      expect([before, after]).toEqual(['2026-06-29', '2026-06-30']);
      expect(proposed([invoice('a', due)], ctx(before))[0]).toMatchObject({
        daysOverdue: 20,
        level: 0,
      });
      expect(proposed([invoice('a', due)], ctx(after))[0]).toMatchObject({
        daysOverdue: 21,
        level: 1,
      });
    });

    it('does not propose an invoice on its due day', () => {
      expect(proposed([invoice('a', before)], ctx(before))).toEqual([]);
    });
  });

  it('never proposes blocked invoices or customers', () => {
    const rows = [
      invoice('inv', '2026-05-01', {
        dunning_state: { current_level: 0, blocked: true, block_until: null },
      }),
      invoice('cust', '2026-05-01', {
        customer: {
          type: CustomerType.COMPANY,
          dunning_block: { block_until: null },
        },
      }),
      invoice('expired', '2026-05-01', {
        dunning_state: {
          current_level: 0,
          blocked: true,
          block_until: new Date('2026-06-01T00:00:00.000Z'),
        },
      }),
    ];
    expect(proposed(rows, ctx('2026-06-29')).map((p) => p.invoiceId)).toEqual([
      'expired',
    ]);
  });

  it('does not propose invoices with a PENDING or UNKNOWN payment', () => {
    const rows = ['PENDING', 'UNKNOWN'].map((status, index) =>
      invoice(`p${index}`, '2026-05-01', {
        payments: [{ status: status as 'PENDING', amount: dec(20) }],
      }),
    );
    expect(proposed(rows, ctx('2026-06-29'))).toEqual([]);
  });

  it('keeps the outstanding free of fees', () => {
    const [position] = proposed(
      [invoice('a', '2026-05-01')],
      ctx('2026-06-29'),
    );
    expect(position.outstanding.toFixed(2)).toBe('120.00');
    expect(position.fee.toFixed(2)).toBe('40.00');
  });

  it('lists invoices without a valid due day as payment term missing', () => {
    const rows = [
      invoice('null', null),
      invoice('before-invoice', '2025-12-01'),
    ];
    const result = evaluateInvoices(rows, ctx('2026-06-29'));
    expect(result.positions).toEqual([]);
    expect(result.missing.map((entry) => entry.invoiceId)).toEqual([
      'null',
      'before-invoice',
    ]);
  });

  it('skips settled, non-EUR and below-minimum invoices', () => {
    const rows = [
      invoice('paid', '2026-05-01', {
        payments: [{ status: 'SETTLED', amount: dec(120) }],
      }),
      invoice('usd', '2026-05-01', { currency: 'USD' }),
      invoice('small', '2026-05-01', { total_gross: dec(5) }),
    ];
    const context = ctx('2026-06-29', {
      levels: [
        level(0, 7, { min_amount: dec(10) }),
        level(1, 21, { min_amount: dec(10) }),
      ],
    });
    expect(proposed(rows, context)).toEqual([]);
  });

  it('proposes the 40 EUR flat fee once per invoice across level 1 and 2', () => {
    const first = proposed([invoice('a', '2026-06-01')], ctx('2026-06-29'));
    expect(first[0]).toMatchObject({ level: 1 });
    expect(first[0].fee.toFixed(2)).toBe('40.00');
    const second = proposed(
      [
        invoice('a', '2026-05-20', {
          dunning_state: {
            current_level: 1,
            blocked: false,
            block_until: null,
          },
        }),
      ],
      ctx('2026-06-29'),
    );
    expect(second[0]).toMatchObject({ level: 2 });
    expect(second[0].fee.toFixed(2)).toBe('0.00');
  });

  it('does not repeat a notice at a level that was already sent', () => {
    const rows = [
      invoice('a', '2026-06-01', {
        dunning_state: { current_level: 1, blocked: false, block_until: null },
      }),
    ];
    expect(proposed(rows, ctx('2026-06-29'))).toEqual([]);
  });

  it('proposes no flat fee when the B2B flat fee is switched off', () => {
    const [position] = proposed(
      [invoice('a', '2026-06-01')],
      ctx('2026-06-29', { flatFeeEnabled: false }),
    );
    expect(position.fee.toFixed(2)).toBe('0.00');
  });

  describe('groupNotices', () => {
    const entries = (rows: ProposalInvoiceRow[], context: ProposalContext) =>
      evaluateInvoices(rows, context).positions;

    it('groups per customer with the highest position level', () => {
      const notices = groupNotices(
        entries(
          [
            invoice('a', '2026-06-01'),
            invoice('b', '2026-05-10', {
              dunning_state: {
                current_level: 1,
                blocked: false,
                block_until: null,
              },
            }),
          ],
          ctx('2026-06-29'),
        ),
        LEVELS,
      );
      expect(notices).toHaveLength(1);
      expect(notices[0].level).toBe(2);
      expect(notices[0].positions.map((p) => p.level).sort()).toEqual([1, 2]);
      expect(notices[0].outstandingTotal.toFixed(2)).toBe('240.00');
      // Only the first fee-bearing notice of an invoice carries the flat fee.
      expect(notices[0].feeTotal.toFixed(2)).toBe('40.00');
    });

    it('gives a level-0 reminder no fee, private or company', () => {
      const rows = [
        invoice('c', '2026-06-18'),
        invoice('p', '2026-06-18', {
          customer_id: 'c2',
          customer: { type: CustomerType.PRIVATE, dunning_block: null },
        }),
      ];
      const levels = [
        level(0, 7),
        level(1, 21, {
          postage_amount_private: dec(2),
          fee_amount_private: dec(5),
          consumer_fee_agb_confirmed: true,
        }),
      ];
      const notices = groupNotices(
        entries(rows, ctx('2026-06-29', { levels })),
        levels,
      );
      expect(notices.map((n) => [n.level, n.feeTotal.toFixed(2)])).toEqual([
        [0, '0.00'],
        [0, '0.00'],
      ]);
    });

    it('proposes only postage to a private customer without AGB confirmation', () => {
      const levels = [
        level(0, 7),
        level(1, 21, {
          postage_amount_private: dec(2),
          fee_amount_private: dec(5),
          consumer_fee_agb_confirmed: false,
        }),
      ];
      const rows = [
        invoice('p', '2026-06-01', {
          customer: { type: CustomerType.PRIVATE, dunning_block: null },
        }),
      ];
      const [notice] = groupNotices(
        entries(rows, ctx('2026-06-29', { levels })),
        levels,
      );
      expect(notice.feeTotal.toFixed(2)).toBe('2.00');
    });

    it('adds the consumer fee when the AGB confirmation exists', () => {
      const levels = [
        level(0, 7),
        level(1, 21, {
          fee_amount_private: dec(5),
          consumer_fee_agb_confirmed: true,
        }),
      ];
      const rows = [
        invoice('p', '2026-06-01', {
          customer: { type: CustomerType.PRIVATE, dunning_block: null },
        }),
      ];
      const [notice] = groupNotices(
        entries(rows, ctx('2026-06-29', { levels })),
        levels,
      );
      expect(notice.feeTotal.toFixed(2)).toBe('5.00');
    });
  });

  describe('fees in Germany need default of payment (AUT-4872)', () => {
    const today = '2026-06-29';
    const levels = [
      level(0, 7),
      level(1, 21, {
        postage_amount_private: dec(1.2),
        fee_amount_private: dec(5),
        consumer_fee_agb_confirmed: true,
      }),
      level(2, 35),
    ];
    const company = { type: CustomerType.COMPANY, dunning_block: null };
    const consumer = { type: CustomerType.PRIVATE, dunning_block: null };
    /** An earlier notice that was sent; its deadline is over unless told otherwise. */
    const sent = (index: number, deadline = '2026-06-20', holds = false) => ({
      level: index,
      holds_b2b_flat_fee: holds,
      notice: {
        sent_at: new Date('2026-06-13T10:00:00.000Z'),
        snapshot: { new_deadline: deadline },
      },
    });
    /** Level, fees and left-out fees of the one notice, for a German or an Austrian company. */
    const result = (
      countryIso: LegalEntityCountry,
      ...rows: ProposalInvoiceRow[]
    ) => {
      const context = ctx(today, { levels, countryIso });
      const [notice] = groupNotices(
        evaluateInvoices(rows, context).positions,
        levels,
      );
      return [
        notice.level,
        notice.feeTotal.toFixed(2),
        notice.feeWithheldCount,
      ];
    };

    it.each([
      ['company, 25 days, no notice', '2026-06-04', company, [], '0.00', 1],
      ['company, 30 days, no notice', '2026-05-30', company, [], '0.00', 1],
      ['company, 31 days, no notice', '2026-05-29', company, [], '40.00', 0],
      ['company, 25 days, reminded', '2026-06-04', company, [0], '40.00', 0],
      ['consumer, 25 days, no notice', '2026-06-04', consumer, [], '0.00', 1],
      ['consumer, 179 days, no notice', '2026-01-01', consumer, [], '0.00', 1],
      ['consumer, 25 days, reminded', '2026-06-04', consumer, [0], '6.20', 0],
    ])('DE %s', (_name, due, customer, notices, fee, withheld) => {
      const row = invoice('a', due, {
        customer,
        dunningPositions: notices.map((index) => sent(index)),
      });
      expect(result('DE', row)).toEqual([1, fee, withheld]);
    });

    it('AT charges the same first letters at once', () => {
      expect(result('AT', invoice('a', '2026-06-04'))).toEqual([1, '40.00', 0]);
      expect(
        result('AT', invoice('p', '2026-06-04', { customer: consumer })),
      ).toEqual([1, '6.20', 0]);
    });

    it('charges the 40 EUR on level 2 when the first letter had none, and never twice', () => {
      const later = (country: LegalEntityCountry, holds: boolean) =>
        result(
          country,
          invoice('a', '2026-05-20', {
            dunning_state: {
              current_level: 1,
              blocked: false,
              block_until: null,
            },
            dunningPositions: [sent(1, '2026-06-20', holds)],
          }),
        );
      expect(later('DE', false)).toEqual([2, '40.00', 0]);
      expect(later('DE', true)).toEqual([2, '0.00', 0]);
      expect(later('AT', false)).toEqual([2, '0.00', 0]);
    });

    it('decides per company invoice, and per letter for a consumer', () => {
      const rows = (customer: ProposalInvoiceRow['customer']) => [
        invoice('new', '2026-06-04', { customer }),
        invoice('reminded', '2026-06-04', {
          customer,
          dunningPositions: [sent(0)],
        }),
      ];
      expect(result('DE', ...rows(company))).toEqual([1, '40.00', 1]);
      expect(result('DE', ...rows(consumer))).toEqual([1, '6.20', 0]);
    });

    it('names no left-out fee when none would be charged', () => {
      const reminder = invoice('a', '2026-06-18');
      expect(result('DE', reminder)).toEqual([0, '0.00', 0]);
      const [position] = proposed(
        [invoice('a', '2026-06-04')],
        ctx(today, { flatFeeEnabled: false, countryIso: 'DE' }),
      );
      expect(position.feeWithheld).toBe(false);
    });
  });
});
