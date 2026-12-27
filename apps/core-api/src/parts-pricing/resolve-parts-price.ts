import {
  CostBearer,
  PartsPriceBasis,
  PriceSource,
  Prisma,
} from '@prisma/client';

/**
 * AUT-4354 (ADR-0056): the one place that decides what a part costs on a document line. Pure: the caller loads the
 * part, the deciding group and its rules once per document (`parts-pricing.load.ts`).
 */

export type PriceRule = {
  id: string;
  sequence: number;
  name: string;
  brandId: number | null;
  partsGroupId: string | null;
  revenueGroupId: number | null;
  rangeBasis: 'COST' | 'SALES_PRICE' | null;
  rangeMin: Prisma.Decimal | null;
  rangeMax: Prisma.Decimal | null;
  /** Calendar days (YYYY-MM-DD), both inclusive. */
  validFrom: string | null;
  validTo: string | null;
  basis: PartsPriceBasis;
  priceListId: string | null;
  markupPercent: Prisma.Decimal;
  discountPercent: Prisma.Decimal;
};

export type PricedPart = {
  brandId: number | null;
  partsGroupId: string | null;
  revenueGroupId: number | null;
  costPrice: Prisma.Decimal | null;
  salesPrice: Prisma.Decimal | null;
  /** Price per price list on the pricing day. */
  listPrices: ReadonlyMap<string, Prisma.Decimal>;
};

export type PriceGroup = { code: string; rules: readonly PriceRule[] };

export type SkippedRuleReason = 'NO_COST' | 'NO_LIST_PRICE' | 'NO_SALES_PRICE';

export type ResolvedPartsPrice = {
  unitPrice: Prisma.Decimal;
  /** Percent; 0 = no line discount. */
  discountPercent: Prisma.Decimal;
  source: PriceSource;
  groupCode: string | null;
  ruleId: string | null;
  ruleName: string | null;
  basis: PartsPriceBasis | null;
  /** True when there is no price at all: the line shows a warning. */
  noPrice: boolean;
  belowCost: boolean;
  skipped: { ruleId: string; ruleName: string; reason: SkippedRuleReason }[];
};

export type ResolvePartsPriceInput = {
  part: PricedPart;
  /** The group that decides: the customer's, or the payer's for warranty and internal lines; null = none. */
  group: PriceGroup | null;
  day: string;
  costBearer?: CostBearer | null;
  /** AUT-3381: fixed percentage of the deciding customer; applies when no group rule matches. */
  customerDiscountPercent?: Prisma.Decimal | null;
  manualPrice?: Prisma.Decimal | null;
  packagePrice?: Prisma.Decimal | null;
};

const ZERO = new Prisma.Decimal(0);
const HUNDRED = new Prisma.Decimal(100);

function cents(value: Prisma.Decimal): Prisma.Decimal {
  return value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

/** A basis of 0 or less counts as missing. */
function positive(value: Prisma.Decimal | null | undefined) {
  return value && value.gt(0) ? value : null;
}

function inRange(rule: PriceRule, part: PricedPart): boolean {
  if (!rule.rangeBasis) return true;
  const tested = positive(
    rule.rangeBasis === 'COST' ? part.costPrice : part.salesPrice,
  );
  if (!tested) return false;
  // Half-open: from <= value < to.
  return (
    (!rule.rangeMin || tested.gte(rule.rangeMin)) &&
    (!rule.rangeMax || tested.lt(rule.rangeMax))
  );
}

function matchesPart(rule: PriceRule, part: PricedPart): boolean {
  return (
    (rule.brandId === null || rule.brandId === part.brandId) &&
    (rule.partsGroupId === null || rule.partsGroupId === part.partsGroupId) &&
    (rule.revenueGroupId === null ||
      rule.revenueGroupId === part.revenueGroupId)
  );
}

function validOn(rule: PriceRule, day: string): boolean {
  return (
    (rule.validFrom === null || rule.validFrom <= day) &&
    (rule.validTo === null || rule.validTo >= day)
  );
}

/** A rule matches when every filled condition matches. */
export function ruleMatches(
  rule: PriceRule,
  part: PricedPart,
  day: string,
): boolean {
  return matchesPart(rule, part) && validOn(rule, day) && inRange(rule, part);
}

const MISSING_BASIS: Record<PartsPriceBasis, SkippedRuleReason> = {
  SALES_PRICE: 'NO_SALES_PRICE',
  COST: 'NO_COST',
  PRICE_LIST: 'NO_LIST_PRICE',
};

function basisValue(rule: PriceRule, part: PricedPart) {
  if (rule.basis === 'COST') return positive(part.costPrice);
  if (rule.basis === 'SALES_PRICE') return positive(part.salesPrice);
  return positive(part.listPrices.get(rule.priceListId ?? ''));
}

/** Net price per piece after the discount is below the cost of the part. */
export function isBelowCost(
  unitPrice: Prisma.Decimal,
  discountPercent: Prisma.Decimal,
  costPrice: Prisma.Decimal | null,
): boolean {
  const cost = positive(costPrice);
  if (!cost) return false;
  return unitPrice.mul(HUNDRED.sub(discountPercent)).div(HUNDRED).lt(cost);
}

function result(
  part: PricedPart,
  values: Partial<ResolvedPartsPrice> &
    Pick<ResolvedPartsPrice, 'unitPrice' | 'source'>,
): ResolvedPartsPrice {
  const discountPercent = values.discountPercent ?? ZERO;
  return {
    discountPercent,
    groupCode: null,
    ruleId: null,
    ruleName: null,
    basis: null,
    noPrice: false,
    belowCost: isBelowCost(values.unitPrice, discountPercent, part.costPrice),
    skipped: [],
    ...values,
  };
}

/** Somebody else pays warranty, goodwill and internal lines: the customer's discount does not apply. */
function fixedDiscount(input: ResolvePartsPriceInput) {
  const ownBill = !input.costBearer || input.costBearer === CostBearer.CUSTOMER;
  return ownBill ? positive(input.customerDiscountPercent) : null;
}

/** No rule matched: the sales price, less the customer's fixed discount. A missing price gets no discount. */
function commonPrice(
  input: ResolvePartsPriceInput,
  skipped: ResolvedPartsPrice['skipped'],
): ResolvedPartsPrice {
  const salesPrice = positive(input.part.salesPrice);
  const discount = salesPrice ? fixedDiscount(input) : null;
  return result(input.part, {
    unitPrice: salesPrice ?? ZERO,
    discountPercent: discount ?? ZERO,
    source: discount ? 'CUSTOMER_DISCOUNT' : 'COMMON_PRICE',
    noPrice: !salesPrice,
    skipped,
  });
}

/** The first rule by sequence that matches and can calculate wins; goodwill and no group give the sales price. */
export function resolvePartsPrice(
  input: ResolvePartsPriceInput,
): ResolvedPartsPrice {
  const { part, group, day, manualPrice, packagePrice } = input;
  if (manualPrice) {
    return result(part, { unitPrice: manualPrice, source: 'MANUAL' });
  }
  if (packagePrice) {
    return result(part, { unitPrice: packagePrice, source: 'PACKAGE' });
  }
  const skipped: ResolvedPartsPrice['skipped'] = [];
  const rules =
    input.costBearer === CostBearer.GOODWILL
      ? []
      : [...(group?.rules ?? [])].sort((a, b) => a.sequence - b.sequence);
  for (const rule of rules) {
    if (!ruleMatches(rule, part, day)) continue;
    const basis = basisValue(rule, part);
    if (!basis) {
      skipped.push({
        ruleId: rule.id,
        ruleName: rule.name,
        reason: MISSING_BASIS[rule.basis],
      });
      continue;
    }
    return result(part, {
      unitPrice: cents(basis.mul(HUNDRED.add(rule.markupPercent)).div(HUNDRED)),
      discountPercent: rule.discountPercent,
      source: 'GROUP_RULE',
      groupCode: group!.code,
      ruleId: rule.id,
      ruleName: rule.name,
      basis: rule.basis,
      skipped,
    });
  }
  return commonPrice(input, skipped);
}
