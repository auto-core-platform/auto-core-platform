import { describe, expect, it } from 'vitest';
import {
  calculateRetail,
  findMatchingMarginRule,
  MarginRuleItem,
  retailFromCost,
  roundPrice,
} from './retail-from-cost.util.js';

describe('retailFromCost and roundPrice', () => {
  describe('roundPrice', () => {
    it('handles ROUND_90 strategy', () => {
      expect(roundPrice(12.35, 'ROUND_90')).toBe(12.9);
      expect(roundPrice(12.0, 'ROUND_90')).toBe(12.9);
      expect(roundPrice(12.92, 'ROUND_90')).toBe(13.9);
      expect(roundPrice(12.9, 'ROUND_90')).toBe(12.9);
      expect(roundPrice(0.5, 'ROUND_90')).toBe(0.9);
    });

    it('handles ROUND_99 strategy', () => {
      expect(roundPrice(12.35, 'ROUND_99')).toBe(12.99);
      expect(roundPrice(12.0, 'ROUND_99')).toBe(12.99);
      expect(roundPrice(12.99, 'ROUND_99')).toBe(12.99);
      expect(roundPrice(13.01, 'ROUND_99')).toBe(13.99);
    });

    it('handles WHOLE_EURO strategy', () => {
      expect(roundPrice(12.35, 'WHOLE_EURO')).toBe(12);
      expect(roundPrice(12.5, 'WHOLE_EURO')).toBe(13);
      expect(roundPrice(12.8, 'WHOLE_EURO')).toBe(13);
    });

    it('handles NONE strategy (default 2 decimals)', () => {
      expect(roundPrice(12.345, 'NONE')).toBe(12.35);
      expect(roundPrice(12.344, 'NONE')).toBe(12.34);
      expect(roundPrice(10.0, 'NONE')).toBe(10);
      expect(roundPrice(12.345)).toBe(12.35);
    });
  });

  describe('retailFromCost', () => {
    const defaultMarkupRule: MarginRuleItem = {
      priority: 10,
      markup_percent: 50,
      use_supplier_rrp: false,
      rounding: 'NONE',
      is_active: true,
    };

    it('returns null when rules array is empty or no rule matches', () => {
      expect(retailFromCost(50, null, [])).toBeNull();
      expect(
        retailFromCost(
          50,
          null,
          [{ priority: 1, brand_id: 999, markup_percent: 20 }],
          { brandId: 100 },
        ),
      ).toBeNull();
    });

    describe('missing or invalid cost in markup mode', () => {
      it('returns null when cost is null', () => {
        expect(retailFromCost(null, null, [defaultMarkupRule])).toBeNull();
      });

      it('returns null when cost is undefined', () => {
        expect(retailFromCost(undefined, null, [defaultMarkupRule])).toBeNull();
      });

      it('returns null when cost is 0', () => {
        expect(retailFromCost(0, null, [defaultMarkupRule])).toBeNull();
      });

      it('returns null when cost is negative', () => {
        expect(retailFromCost(-15.5, null, [defaultMarkupRule])).toBeNull();
      });

      it('returns null when cost is NaN', () => {
        expect(
          retailFromCost(Number.NaN, null, [defaultMarkupRule]),
        ).toBeNull();
      });
    });

    describe('RRP mode', () => {
      const rrpRule: MarginRuleItem = {
        priority: 1,
        use_supplier_rrp: true,
        markup_percent: 30,
        rounding: 'NONE',
        is_active: true,
      };

      it('uses supplier RRP when use_supplier_rrp is true and RRP is present', () => {
        expect(retailFromCost(20, 45.5, [rrpRule])).toBe(45.5);
      });

      it('uses supplier RRP even if cost is null', () => {
        expect(retailFromCost(null, 45.5, [rrpRule])).toBe(45.5);
      });

      it('falls back to markup % when RRP is missing (null/undefined)', () => {
        // Cost: 20, markup: 30% -> 20 * 1.30 = 26
        expect(retailFromCost(20, null, [rrpRule])).toBe(26);
        expect(retailFromCost(20, undefined, [rrpRule])).toBe(26);
      });

      it('falls back to markup % when RRP is zero or negative', () => {
        expect(retailFromCost(20, 0, [rrpRule])).toBe(26);
        expect(retailFromCost(20, -5, [rrpRule])).toBe(26);
      });

      it('returns null when RRP is missing and cost is also missing or non-positive', () => {
        expect(retailFromCost(null, null, [rrpRule])).toBeNull();
        expect(retailFromCost(0, null, [rrpRule])).toBeNull();
      });

      it('returns null when RRP is missing and markup_percent is null (prevents silent 0% margin)', () => {
        const rrpOnlyRule: MarginRuleItem = {
          id: 'rrp-only',
          priority: 1,
          use_supplier_rrp: true,
          markup_percent: null,
        };
        expect(retailFromCost(20, null, [rrpOnlyRule])).toBeNull();
        expect(retailFromCost(20, 0, [rrpOnlyRule])).toBeNull();
      });

      it('applies rounding to RRP when specified', () => {
        const rrpRuleRounded: MarginRuleItem = {
          ...rrpRule,
          rounding: 'ROUND_90',
        };
        // RRP 45.20 with ROUND_90 -> 45.90
        expect(retailFromCost(20, 45.2, [rrpRuleRounded])).toBe(45.9);
      });
    });

    describe('precedence and filtering', () => {
      it('matches rules sorted by priority (lowest integer first)', () => {
        const lowPriorityRule: MarginRuleItem = {
          id: 'rule-low',
          priority: 20,
          markup_percent: 20, // 100 -> 120
        };
        const highPriorityRule: MarginRuleItem = {
          id: 'rule-high',
          priority: 5,
          markup_percent: 40, // 100 -> 140
        };

        // Pass in reverse priority order
        const result = retailFromCost(100, null, [
          lowPriorityRule,
          highPriorityRule,
        ]);
        expect(result).toBe(140);
      });

      it('ignores inactive rules', () => {
        const inactiveRule: MarginRuleItem = {
          priority: 1,
          is_active: false,
          markup_percent: 100,
        };
        const activeRule: MarginRuleItem = {
          priority: 10,
          is_active: true,
          markup_percent: 20,
        };

        const result = retailFromCost(100, null, [inactiveRule, activeRule]);
        expect(result).toBe(120);
      });

      it('matches brand when brand_id is specified and falls back to wildcard', () => {
        const brandRule: MarginRuleItem = {
          priority: 1,
          brand_id: 42,
          markup_percent: 50,
        };
        const fallbackRule: MarginRuleItem = {
          priority: 10,
          brand_id: null,
          markup_percent: 25,
        };

        // Matches specific brand
        expect(
          retailFromCost(100, null, [brandRule, fallbackRule], { brandId: 42 }),
        ).toBe(150);

        // Falls back when brand does not match
        expect(
          retailFromCost(100, null, [brandRule, fallbackRule], { brandId: 99 }),
        ).toBe(125);

        // Falls back when context has no brand
        expect(retailFromCost(100, null, [brandRule, fallbackRule], {})).toBe(
          125,
        );
      });

      it('matches revenue group when revenue_group_id is specified', () => {
        const revGroupRule: MarginRuleItem = {
          priority: 1,
          revenue_group_id: 7,
          markup_percent: 60,
        };
        const fallbackRule: MarginRuleItem = {
          priority: 10,
          revenue_group_id: null,
          markup_percent: 10,
        };

        expect(
          retailFromCost(100, null, [revGroupRule, fallbackRule], {
            revenueGroupId: 7,
          }),
        ).toBe(160);

        expect(
          retailFromCost(100, null, [revGroupRule, fallbackRule], {
            revenueGroupId: 8,
          }),
        ).toBe(110);
      });

      it('matches cost range bounds (cost_min and cost_max)', () => {
        const tier1: MarginRuleItem = {
          priority: 1,
          cost_min: 0,
          cost_max: 50,
          markup_percent: 100, // 0..<50 -> 100% markup
        };
        const tier2: MarginRuleItem = {
          priority: 2,
          cost_min: 50,
          cost_max: 100,
          markup_percent: 50, // 50..<100 -> 50% markup
        };
        const tier3: MarginRuleItem = {
          priority: 3,
          cost_min: 100,
          cost_max: null,
          markup_percent: 20, // > 100 -> 20% markup
        };

        const rules = [tier3, tier2, tier1];

        // Cost 30 in tier 1: 30 * 2 = 60
        expect(retailFromCost(30, null, rules)).toBe(60);
        // Cost 50 is the exclusive upper bound of tier 1 and starts tier 2: 50 * 1.5 = 75
        expect(retailFromCost(50, null, rules)).toBe(75);
        // Cost 80 in tier 2: 80 * 1.5 = 120
        expect(retailFromCost(80, null, rules)).toBe(120);
        // Cost 200 in tier 3: 200 * 1.2 = 240
        expect(retailFromCost(200, null, rules)).toBe(240);
      });

      it('treats the upper bound as exclusive: 10.00 matches "10-100", not "0-10"', () => {
        const small: MarginRuleItem = {
          priority: 10,
          cost_min: 0,
          cost_max: 10,
          markup_percent: 60,
        };
        const parts: MarginRuleItem = {
          priority: 20,
          cost_min: 10,
          cost_max: 100,
          markup_percent: 35,
        };
        const rules = [small, parts];

        expect(findMatchingMarginRule(9.99, rules)).toBe(small);
        expect(findMatchingMarginRule(10, rules)).toBe(parts);
        expect(retailFromCost(10, null, rules)).toBe(13.5);
        expect(findMatchingMarginRule(100, rules)).toBeNull();
      });
    });

    describe('markup calculation and rounding', () => {
      it('calculates markup and applies ROUND_90 rounding', () => {
        const rule: MarginRuleItem = {
          priority: 1,
          markup_percent: 20, // 10 * 1.2 = 12 -> ROUND_90 -> 12.90
          rounding: 'ROUND_90',
        };
        expect(retailFromCost(10, null, [rule])).toBe(12.9);
      });

      it('calculates markup and applies ROUND_99 rounding', () => {
        const rule: MarginRuleItem = {
          priority: 1,
          markup_percent: 20, // 10 * 1.2 = 12 -> ROUND_99 -> 12.99
          rounding: 'ROUND_99',
        };
        expect(retailFromCost(10, null, [rule])).toBe(12.99);
      });

      it('calculates markup and applies WHOLE_EURO rounding', () => {
        const rule: MarginRuleItem = {
          priority: 1,
          markup_percent: 23.5, // 10 * 1.235 = 12.35 -> WHOLE_EURO -> 12
          rounding: 'WHOLE_EURO',
        };
        expect(retailFromCost(10, null, [rule])).toBe(12);
      });

      it('defaults to 0% markup when markup_percent is null or undefined', () => {
        const rule: MarginRuleItem = {
          priority: 1,
          markup_percent: null,
          rounding: 'NONE',
        };
        expect(retailFromCost(45.5, null, [rule])).toBe(45.5);
      });
    });
  });
});

describe('calculateRetail', () => {
  const rules: MarginRuleItem[] = [
    {
      id: 'small',
      priority: 1,
      cost_max: 20,
      markup_percent: 60,
      rounding: 'ROUND_90',
    },
    {
      id: 'rrp',
      priority: 2,
      cost_min: 20.01,
      use_supplier_rrp: true,
      rounding: 'NONE',
    },
  ];

  it('returns rule, unrounded price and rounded retail (12.35 x 1.60 -> 19.90)', () => {
    const calc = calculateRetail(12.35, null, rules);
    expect(calc.rule?.id).toBe('small');
    expect(calc.basis).toBe('COST');
    expect(calc.rawPrice).toBeCloseTo(19.76, 2);
    expect(calc.retail).toBe(19.9);
  });

  it('uses the UVP for use_supplier_rrp rules', () => {
    const calc = calculateRetail(30, 49.5, rules);
    expect(calc.basis).toBe('RRP');
    expect(calc.rawPrice).toBe(49.5);
    expect(calc.retail).toBe(49.5);
  });

  it('matches rules on whole cents and prices from the 4 decimal cost', () => {
    // 19.996 -> 20.00 is outside the half-open range below cost_max 20; 19.994 -> 19.99 is inside.
    expect(calculateRetail(19.996, null, rules).rule).toBeNull();
    expect(calculateRetail(19.994, null, rules).rule?.id).toBe('small');
    // AUT-3264: 12.345 stays 12.345 -> 19.752
    const calc = calculateRetail(12.345, null, rules);
    expect(calc.cost).toBe(12.345);
    expect(calc.rawPrice).toBeCloseTo(19.752, 4);
    expect(calc.retail).toBe(19.9);
  });

  it('has no price when no rule matches or the UVP is missing', () => {
    expect(calculateRetail(12.35, null, []).retail).toBeNull();
    expect(calculateRetail(30, null, rules)).toMatchObject({
      rule: { id: 'rrp' },
      retail: null,
    });
  });
});

describe('rounding on the gross price (AUT-3495)', () => {
  const rule = (extra: Partial<MarginRuleItem> = {}): MarginRuleItem[] => [
    { priority: 1, markup_percent: 50, rounding: 'ROUND_90', ...extra },
  ];

  it.each([
    [20, 19.08, 22.9],
    [10, 19.0, 20.9],
    [13, 19.38, 21.9],
  ])(
    'EK 12.35 + 50 % at %i % VAT: %d net, customer pays %d',
    (taxRatePercent, net, gross) => {
      const calc = calculateRetail(12.35, null, rule(), { taxRatePercent });
      expect(calc.rawPrice).toBeCloseTo(18.525, 3);
      expect(calc.retail).toBe(net);
      expect(calc.retailGross).toBe(gross);
    },
  );

  it('takes the next ending when no net price in cents gives the target', () => {
    // 3.90 gross at 10 % has no net price: 3.54 gives 3.89, 3.55 gives 3.91.
    const calc = calculateRetail(2, null, rule(), { taxRatePercent: 10 });
    expect(calc.retailGross).toBe(4.9);
    expect(calc.retail).toBe(4.45);
  });

  it.each([10, 13, 20])(
    'every ROUND_90 and ROUND_99 customer price keeps its ending at %i %',
    (taxRatePercent) => {
      for (const [rounding, ending] of [
        ['ROUND_90', 90],
        ['ROUND_99', 99],
      ] as const) {
        for (let cents = 100; cents <= 5000; cents += 7) {
          const calc = calculateRetail(cents / 100, null, rule({ rounding }), {
            taxRatePercent,
          });
          const net = Math.round(calc.retail! * 100);
          const gross = Math.round((net * (100 + taxRatePercent)) / 100);
          expect(gross % 100).toBe(ending);
          expect(calc.retailGross).toBe(gross / 100);
        }
      }
    },
  );

  it('keeps the unrounded net price without a rounding strategy', () => {
    const calc = calculateRetail(12.36, null, rule({ rounding: 'NONE' }), {
      taxRatePercent: 20,
    });
    expect(calc.retail).toBe(18.54);
    expect(calc.retailGross).toBe(22.25);
  });

  it('reads the UVP as a gross price by default and as net on request', () => {
    const uvp = rule({ use_supplier_rrp: true, rounding: 'NONE' });
    expect(
      calculateRetail(10, 24.9, uvp, { taxRatePercent: 20 }),
    ).toMatchObject({ retail: 20.75, retailGross: 24.9, rawGross: 24.9 });
    expect(
      calculateRetail(10, 24.9, uvp, { taxRatePercent: 20, rrpIsNet: true }),
    ).toMatchObject({ retail: 24.9, retailGross: 29.88 });
  });
});
