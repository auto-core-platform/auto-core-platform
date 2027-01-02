import { describe, expect, it } from 'vitest';
import { CostBearer, Prisma } from '@prisma/client';
import {
  resolvePartsPrice,
  type PricedPart,
  type PriceRule,
} from './resolve-parts-price.js';

const d = (value: number | string) => new Prisma.Decimal(value);
const DAY = '2026-02-28';

const part = (over: Partial<PricedPart> = {}): PricedPart => ({
  brandId: 1,
  partsGroupId: 'pg',
  revenueGroupId: 7,
  costPrice: d(40),
  salesPrice: d(100),
  listPrices: new Map(),
  ...over,
});

const rule = (over: Partial<PriceRule> = {}): PriceRule => ({
  id: 'r1',
  sequence: 1,
  name: 'rule',
  brandId: null,
  partsGroupId: null,
  revenueGroupId: null,
  rangeBasis: null,
  rangeMin: null,
  rangeMax: null,
  validFrom: null,
  validTo: null,
  basis: 'SALES_PRICE',
  priceListId: null,
  markupPercent: d(0),
  discountPercent: d(20),
  ...over,
});

const price = (rules: PriceRule[], over: Partial<PricedPart> = {}) =>
  resolvePartsPrice({
    part: part(over),
    group: { code: 'W', rules },
    day: DAY,
  });

describe('resolvePartsPrice (ADR-0056 acceptance cases)', () => {
  it('gives the sales price without a group (case 1)', () => {
    const out = resolvePartsPrice({ part: part(), group: null, day: DAY });
    expect(out).toMatchObject({ source: 'COMMON_PRICE', noPrice: false });
    expect(out.unitPrice.toFixed(2)).toBe('100.00');
    expect(out.discountPercent.toNumber()).toBe(0);
  });

  it('applies the first matching rule by sequence (case 4)', () => {
    const out = price([
      rule({ id: 'second', sequence: 2, discountPercent: d(30) }),
      rule({ id: 'first', sequence: 1 }),
    ]);
    expect(out).toMatchObject({ ruleId: 'first', groupCode: 'W' });
    expect(out.discountPercent.toNumber()).toBe(20);
  });

  it('excludes the upper bound of a price range (case 5)', () => {
    const ranged = rule({
      rangeBasis: 'SALES_PRICE',
      rangeMin: d(10),
      rangeMax: d(50),
    });
    expect(price([ranged], { salesPrice: d(50) }).source).toBe('COMMON_PRICE');
    expect(price([ranged], { salesPrice: d(10) }).source).toBe('GROUP_RULE');
    expect(price([ranged], { salesPrice: null }).source).toBe('COMMON_PRICE');
  });

  it('tests a cost range on the cost price', () => {
    const ranged = rule({ rangeBasis: 'COST', rangeMin: d(30) });
    expect(price([ranged]).source).toBe('GROUP_RULE');
    expect(price([ranged], { costPrice: null }).source).toBe('COMMON_PRICE');
  });

  it.each([null, d(0)])(
    'skips a cost rule without cost and says why (case 6, cost %s)',
    (costPrice) => {
      const out = price(
        [
          rule({ id: 'cost', basis: 'COST' }),
          rule({ id: 'next', sequence: 2 }),
        ],
        { costPrice },
      );
      expect(out.ruleId).toBe('next');
      expect(out.skipped).toEqual([
        { ruleId: 'cost', ruleName: 'rule', reason: 'NO_COST' },
      ]);
    },
  );

  it('treats valid_from and valid_to as inclusive days (case 7)', () => {
    expect(price([rule({ validFrom: DAY, validTo: DAY })]).source).toBe(
      'GROUP_RULE',
    );
    expect(price([rule({ validTo: '2026-02-27' })]).source).toBe(
      'COMMON_PRICE',
    );
    expect(price([rule({ validFrom: '2026-03-01' })]).source).toBe(
      'COMMON_PRICE',
    );
  });

  it('rounds a markup to cents before the discount (case 20)', () => {
    const list = rule({
      basis: 'PRICE_LIST',
      priceListId: 'L',
      markupPercent: d(20),
      discountPercent: d(10),
    });
    const out = price([list], { listPrices: new Map([['L', d(50)]]) });
    expect(out.unitPrice.toFixed(2)).toBe('60.00');
    expect(out.basis).toBe('PRICE_LIST');
    expect(
      price([list], {
        listPrices: new Map([['L', d('10.33')]]),
      }).unitPrice.toFixed(2),
    ).toBe('12.40');
  });

  it('skips a list rule without a list price (case 21)', () => {
    const out = price([rule({ basis: 'PRICE_LIST', priceListId: 'L' })]);
    expect(out.source).toBe('COMMON_PRICE');
    expect(out.skipped[0].reason).toBe('NO_LIST_PRICE');
  });

  it('matches every filled condition; a part without a part group fails a part group rule (case 28)', () => {
    const out = price(
      [
        rule({ id: 'both', brandId: 1, partsGroupId: 'pg' }),
        rule({ id: 'brand', sequence: 2, brandId: 1 }),
      ],
      { partsGroupId: null },
    );
    expect(out.ruleId).toBe('brand');
    expect(price([rule({ brandId: 2 })]).source).toBe('COMMON_PRICE');
    expect(price([rule({ revenueGroupId: 8 })]).source).toBe('COMMON_PRICE');
  });

  it('stops at a rule with markup 0 and discount 0 (case 29)', () => {
    const out = price([
      rule({ id: 'stop', discountPercent: d(0) }),
      rule({ id: 'later', sequence: 2 }),
    ]);
    expect(out.ruleId).toBe('stop');
    expect(out.discountPercent.toNumber()).toBe(0);
  });

  it('keeps manual and package prices (cases 9 and 15)', () => {
    const input = {
      part: part(),
      group: { code: 'W', rules: [rule()] },
      day: DAY,
    };
    expect(resolvePartsPrice({ ...input, manualPrice: d(55) })).toMatchObject({
      source: 'MANUAL',
      ruleId: null,
    });
    expect(resolvePartsPrice({ ...input, packagePrice: d(75) }).source).toBe(
      'PACKAGE',
    );
  });

  it('ignores the group on goodwill lines (case 24)', () => {
    const out = resolvePartsPrice({
      part: part(),
      group: { code: 'W', rules: [rule()] },
      day: DAY,
      costBearer: CostBearer.GOODWILL,
    });
    expect(out.source).toBe('COMMON_PRICE');
  });

  it('marks a part without any price (case 18)', () => {
    const out = price([], { salesPrice: d(0), costPrice: null });
    expect(out).toMatchObject({ noPrice: true, belowCost: false });
    expect(out.unitPrice.toNumber()).toBe(0);
  });

  it('warns when the net price is below cost', () => {
    expect(price([rule({ discountPercent: d(70) })]).belowCost).toBe(true);
    expect(price([rule({ discountPercent: d(60) })]).belowCost).toBe(false);
  });
});

describe('fixed customer discount (AUT-3381)', () => {
  const resolve = (
    over: Partial<Parameters<typeof resolvePartsPrice>[0]> = {},
  ) =>
    resolvePartsPrice({
      part: part(),
      group: null,
      day: DAY,
      customerDiscountPercent: d(15),
      ...over,
    });

  it('takes the discount off the sales price (case 2)', () => {
    const out = resolve();
    expect(out.source).toBe('CUSTOMER_DISCOUNT');
    expect(out.unitPrice.toFixed(2)).toBe('100.00');
    expect(out.discountPercent.toNumber()).toBe(15);
  });

  it('lets a matching group rule win; the discounts are not added (case 3)', () => {
    const out = resolve({ group: { code: 'W', rules: [rule()] } });
    expect(out.source).toBe('GROUP_RULE');
    expect(out.discountPercent.toNumber()).toBe(20);
  });

  it.each([CostBearer.WARRANTY, CostBearer.GOODWILL, CostBearer.INTERNAL])(
    'does not apply to %s lines',
    (costBearer) => {
      const out = resolve({ costBearer });
      expect(out.source).toBe('COMMON_PRICE');
      expect(out.discountPercent.toNumber()).toBe(0);
    },
  );

  it('never turns a missing price into a discount', () => {
    const out = resolve({ part: part({ salesPrice: null }) });
    expect(out).toMatchObject({ source: 'COMMON_PRICE', noPrice: true });
    expect(out.discountPercent.toNumber()).toBe(0);
  });
});
