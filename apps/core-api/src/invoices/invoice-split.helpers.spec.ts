import { describe, expect, it } from 'vitest';
import { ConflictException } from '@nestjs/common';
import { CostBearer, Prisma } from '@prisma/client';
import {
  applyPayerLaborRate,
  buildInternalSettlementSummary,
  effectiveLineCostBearer,
  hasNonCustomerCostBearer,
  splitGoodwillLine,
  splitLinesByCostBearer,
} from './invoice-split.helpers.js';
import { pickCostBearerPayer } from './payer/third-party-payer.js';
import { calculateInvoiceTotals } from './invoice-creation.helpers.js';

type SplitLine = Parameters<typeof splitGoodwillLine>[0];
const line = (
  id: string,
  over: Record<string, unknown> = {},
): Parameters<typeof splitLinesByCostBearer>[0][number] => ({
  id,
  description: id,
  type: 'LABOR',
  quantity: new Prisma.Decimal(1),
  unit_price: new Prisma.Decimal(100),
  tax_rate: new Prisma.Decimal(20),
  cost_bearer: CostBearer.CUSTOMER,
  ...over,
});

describe('invoice-split.helpers', () => {
  describe('effectiveLineCostBearer', () => {
    it('prefers the line, then the task, then CUSTOMER', () => {
      expect(
        effectiveLineCostBearer(
          { cost_bearer: CostBearer.WARRANTY },
          { cost_bearer: CostBearer.INTERNAL },
        ),
      ).toBe(CostBearer.INTERNAL);
      expect(
        effectiveLineCostBearer({ cost_bearer: CostBearer.WARRANTY }, {}),
      ).toBe(CostBearer.WARRANTY);
      expect(effectiveLineCostBearer({}, {})).toBe(CostBearer.CUSTOMER);
    });
  });

  describe('splitGoodwillLine', () => {
    it('splits 50/50 by amount and keeps quantity and price when the halves are cent-exact', () => {
      const { customer, goodwill } = splitGoodwillLine(
        line('g', {
          cost_bearer: CostBearer.GOODWILL,
          customer_share_pct: 50,
          quantity: new Prisma.Decimal('2'),
          unit_price: new Prisma.Decimal('100'),
        }) as SplitLine,
      );
      expect(new Prisma.Decimal(customer!.quantity).toFixed(3)).toBe('2.000');
      expect(new Prisma.Decimal(customer!.unit_price!).toFixed(2)).toBe(
        '50.00',
      );
      expect(new Prisma.Decimal(goodwill!.unit_price!).toFixed(2)).toBe(
        '50.00',
      );
      expect(customer!.cost_bearer).toBe(CostBearer.CUSTOMER);
      expect(goodwill!.cost_bearer).toBe(CostBearer.GOODWILL);
    });

    it.each([
      ['3', '99.99', '50'],
      ['1', '100', '33.33'],
      ['0.333', '19.99', '66.67'],
      ['7', '13.37', '12.5'],
    ])(
      'the two parts add up exactly to the line net (qty %s x %s at %s %)',
      (qty, price, share) => {
        const original = line('g', {
          cost_bearer: CostBearer.GOODWILL,
          customer_share_pct: share,
          quantity: new Prisma.Decimal(qty),
          unit_price: new Prisma.Decimal(price),
        });
        const { customer, goodwill } = splitGoodwillLine(original as SplitLine);
        const lineNet = (l: { quantity: unknown; unit_price?: unknown }) =>
          calculateInvoiceTotals([l as never]).totalNet;
        const expected = lineNet(original);
        expect(lineNet(customer!).add(lineNet(goodwill!)).toFixed(2)).toBe(
          expected.toFixed(2),
        );
      },
    );

    it('drops the gross price of the parts because it belonged to the whole line', () => {
      const { customer, goodwill } = splitGoodwillLine(
        line('g', {
          cost_bearer: CostBearer.GOODWILL,
          customer_share_pct: 50,
          gross_unit_price: new Prisma.Decimal('120'),
        }) as SplitLine,
      );
      expect(customer!.gross_unit_price).toBeNull();
      expect(goodwill!.gross_unit_price).toBeNull();
    });

    it('bills everything to goodwill without a share and to the customer at 100 %', () => {
      expect(splitGoodwillLine(line('g') as SplitLine).customer).toBeNull();
      const full = splitGoodwillLine(
        line('g', { customer_share_pct: 100 }) as SplitLine,
      );
      expect(full.goodwill).toBeNull();
      expect(full.customer).not.toBeNull();
    });

    it('works out the Altteil base once per part line and splits it by the share', () => {
      const exchange = line('x', {
        type: 'PART',
        line_kind: 'PART_EXCHANGE',
        cost_bearer: CostBearer.GOODWILL,
        customer_share_pct: 30,
        quantity: new Prisma.Decimal(1),
        unit_price: new Prisma.Decimal(400),
        catalog_item: { retail_price: new Prisma.Decimal('500.00') },
      }) as SplitLine;

      const { customer, goodwill } = splitGoodwillLine(exchange);

      expect(customer!.core_value_net?.toString()).toBe('15');
      expect(goodwill!.core_value_net?.toString()).toBe('35');
    });

    it('AUT-4775: a free labor line takes no goodwill share at the payer rate', () => {
      const { customer, goodwill } = splitGoodwillLine(
        line('g', {
          cost_bearer: CostBearer.GOODWILL,
          customer_share_pct: 50,
          unit_price: new Prisma.Decimal(0),
          free_of_charge: true,
        }) as SplitLine,
        { goodwillLaborRate: new Prisma.Decimal(80) },
      );
      expect([customer, goodwill]).toEqual([null, null]);
    });

    it('rejects a share outside 0..100', () => {
      expect(() =>
        splitGoodwillLine(line('g', { customer_share_pct: 101 }) as SplitLine),
      ).toThrow('between 0 and 100');
    });
  });

  describe('splitLinesByCostBearer', () => {
    it('makes one group per bearer and leaves internal lines out', () => {
      const split = splitLinesByCostBearer([
        line('c1'),
        line('w1', {
          cost_bearer: CostBearer.WARRANTY,
          _warrantyClaimId: 'claim-1',
        }),
        line('i1', { cost_bearer: CostBearer.INTERNAL }),
        line('c2'),
      ]);
      expect(split.groups.map((g) => g.costBearer)).toEqual([
        CostBearer.CUSTOMER,
        CostBearer.WARRANTY,
      ]);
      expect(split.groups[0].lines).toHaveLength(2);
      expect(split.groups[1].claimGroup).toBeNull();
      expect(split.internalLines).toHaveLength(1);
    });

    it('makes one group per claim, and one for the lines without a claim (AUT-4656)', () => {
      const warranty = (id: string, claimId: string | null) =>
        line(id, {
          cost_bearer: CostBearer.WARRANTY,
          _warrantyClaimId: claimId,
        });
      const split = splitLinesByCostBearer(
        [
          line('c1'),
          warranty('w1', 'claim-1'),
          warranty('w2', 'claim-2'),
          warranty('w3', null),
          warranty('w4', 'claim-1'),
        ],
        { perClaim: true },
      );

      expect(
        split.groups.map((g) => [g.claimGroup, g.lines.map((l) => l.id)]),
      ).toEqual([
        [null, ['c1']],
        ['claim-1', ['w1', 'w4']],
        ['claim-2', ['w2']],
        ['none', ['w3']],
      ]);
    });

    it('totals per bearer add up to the order total (goodwill 50/50)', () => {
      const input = [
        line('c1'),
        line('g1', {
          cost_bearer: CostBearer.GOODWILL,
          customer_share_pct: 50,
          unit_price: new Prisma.Decimal('99.99'),
          quantity: new Prisma.Decimal('3'),
        }),
        line('w1', {
          cost_bearer: CostBearer.WARRANTY,
          unit_price: new Prisma.Decimal('45.50'),
        }),
      ];
      const split = splitLinesByCostBearer(input);
      const perBearerNet = split.groups.reduce(
        (sum, group) => sum.add(calculateInvoiceTotals(group.lines).totalNet),
        new Prisma.Decimal(0),
      );
      const orderNet = input.reduce(
        (sum, l) =>
          sum.add(
            new Prisma.Decimal(l.quantity).mul(
              new Prisma.Decimal(l.unit_price ?? 0),
            ),
          ),
        new Prisma.Decimal(0),
      );
      // 99.99 x 3 = 299.97 is split by amount (149.99 + 149.98): the invoices add up exactly.
      expect(orderNet.toFixed(2)).toBe('445.47');
      expect(perBearerNet.toFixed(2)).toBe(orderNet.toFixed(2));
      expect(split.groups.map((g) => g.costBearer)).toEqual([
        CostBearer.CUSTOMER,
        CostBearer.WARRANTY,
        CostBearer.GOODWILL,
      ]);
    });

    it('treats a line without a bearer as CUSTOMER', () => {
      const split = splitLinesByCostBearer([line('x', { cost_bearer: null })]);
      expect(split.groups).toHaveLength(1);
      expect(split.groups[0].costBearer).toBe(CostBearer.CUSTOMER);
    });
  });

  describe('hasNonCustomerCostBearer', () => {
    it('is false for customer-only orders and true as soon as one line differs', () => {
      expect(
        hasNonCustomerCostBearer([{ line_items: [{}, { cost_bearer: null }] }]),
      ).toBe(false);
      expect(
        hasNonCustomerCostBearer([
          { line_items: [{ cost_bearer: CostBearer.INTERNAL }] },
        ]),
      ).toBe(true);
      expect(
        hasNonCustomerCostBearer([
          { cost_bearer: CostBearer.GOODWILL, line_items: [{}] },
        ]),
      ).toBe(true);
    });
  });

  describe('pickCostBearerPayer', () => {
    const group = { hourly_rate: new Prisma.Decimal(90), is_active: true };
    it('prefers the payer of the vehicle make over the default payer', () => {
      const picked = pickCostBearerPayer(
        [
          {
            brand_id: null,
            payer_customer_id: 'default',
            labor_price_group: null,
          },
          {
            brand_id: 7,
            payer_customer_id: 'make-7',
            labor_price_group: group,
          },
        ],
        CostBearer.WARRANTY,
        7,
      );
      expect(picked.payerCustomerId).toBe('make-7');
      expect(picked.laborHourlyRate?.toFixed(2)).toBe('90.00');
    });

    it('falls back to the default payer', () => {
      const picked = pickCostBearerPayer(
        [
          {
            brand_id: null,
            payer_customer_id: 'default',
            labor_price_group: null,
          },
        ],
        CostBearer.GOODWILL,
        7,
      );
      expect(picked.payerCustomerId).toBe('default');
      expect(picked.laborHourlyRate).toBeNull();
    });

    it('blocks when no payer is configured', () => {
      expect(() => pickCostBearerPayer([], CostBearer.WARRANTY, 7)).toThrow(
        ConflictException,
      );
    });

    it('blocks when the payer is ambiguous', () => {
      const row = {
        brand_id: null,
        payer_customer_id: 'a',
        labor_price_group: null,
      };
      expect(() =>
        pickCostBearerPayer(
          [row, { ...row, payer_customer_id: 'b' }],
          CostBearer.WARRANTY,
          null,
        ),
      ).toThrow('Several payers');
    });

    it('ignores an inactive labor price group', () => {
      const picked = pickCostBearerPayer(
        [
          {
            brand_id: null,
            payer_customer_id: 'p',
            labor_price_group: { ...group, is_active: false },
          },
        ],
        CostBearer.WARRANTY,
        null,
      );
      expect(picked.laborHourlyRate).toBeNull();
    });
  });

  describe('applyPayerLaborRate', () => {
    it('applies the payer rate to hourly labor lines only', () => {
      const rate = new Prisma.Decimal(80);
      const out = applyPayerLaborRate(
        [
          line('l'),
          line('p', { type: 'PART' }),
          line('pkg', { package_group_id: 'g1' }),
        ],
        rate,
      );
      expect(new Prisma.Decimal(out[0].unit_price!).eq(80)).toBe(true);
      expect(new Prisma.Decimal(out[1].unit_price!).eq(100)).toBe(true);
      expect(new Prisma.Decimal(out[2].unit_price!).eq(100)).toBe(true);
    });

    it('drops the stale gross price of a replaced labor rate so net, VAT and gross agree', () => {
      const [out] = applyPayerLaborRate(
        [line('l', { gross_unit_price: new Prisma.Decimal('120') })],
        new Prisma.Decimal(80),
      );
      expect(out.gross_unit_price).toBeNull();
      const totals = calculateInvoiceTotals([out]);
      expect(totals.totalNet.toFixed(2)).toBe('80.00');
      expect(totals.totalGross.toFixed(2)).toBe('96.00');
    });

    it('AUT-4352: keeps a fixed price against the payer rate', () => {
      const [out] = applyPayerLaborRate(
        [line('fixed', { is_fixed_price: true })],
        new Prisma.Decimal(80),
      );
      expect(new Prisma.Decimal(out.unit_price!).eq(100)).toBe(true);
    });

    it.each([{ free_of_charge: true }, { is_free_of_charge: true }])(
      'AUT-4775: a free labor line that was never priced stays free (%j)',
      (mark) => {
        const [out] = applyPayerLaborRate(
          [line('free', { unit_price: new Prisma.Decimal(0), ...mark })],
          new Prisma.Decimal(80),
        );
        expect(new Prisma.Decimal(out.unit_price!).toFixed(2)).toBe('0.00');
      },
    );

    it('is a no-op without a payer rate', () => {
      const lines = [line('l')];
      expect(applyPayerLaborRate(lines, null)).toBe(lines);
    });
  });

  describe('buildInternalSettlementSummary', () => {
    it('is null without internal lines and sums the net otherwise', () => {
      expect(buildInternalSettlementSummary([])).toBeNull();
      expect(
        buildInternalSettlementSummary([
          line('a', { quantity: new Prisma.Decimal(2) }),
          line('b'),
        ]),
      ).toEqual({ lineCount: 2, totalNet: '300.00' });
    });
  });
});
