import { grossFromNet, netFromGross } from './vat-price.js';
import { roundUnitPriceNumber } from '../common/utils/unit-price.js';

export type MarginRounding = 'NONE' | 'ROUND_90' | 'ROUND_99' | 'WHOLE_EURO';

export interface MarginRuleItem {
  id?: string;
  priority: number;
  brand_id?: number | null;
  revenue_group_id?: number | null;
  cost_min?: number | null;
  cost_max?: number | null;
  markup_percent?: number | null;
  use_supplier_rrp?: boolean;
  rounding?: MarginRounding;
  is_active?: boolean;
}

/**
 * Rounds a calculated price according to the specified rounding strategy.
 *
 * Strategies:
 * - NONE: Standard rounding to 2 decimal places.
 * - ROUND_90: Rounds up to the nearest ending of .90 (e.g. 12.35 -> 12.90, 12.00 -> 12.90, 12.92 -> 13.90).
 * - ROUND_99: Rounds up to the nearest ending of .99 (e.g. 12.35 -> 12.99, 12.00 -> 12.99).
 * - WHOLE_EURO: Rounds to nearest whole integer (e.g. 12.35 -> 12.00, 12.50 -> 13.00).
 */
export function roundPrice(
  price: number,
  strategy: MarginRounding = 'NONE',
): number {
  if (typeof price !== 'number' || !Number.isFinite(price)) {
    return 0;
  }

  // Pre-normalize to 2 decimal places to avoid IEEE 754 float precision drift
  const normalized = Math.round(price * 100) / 100;

  switch (strategy) {
    case 'WHOLE_EURO':
      return Math.round(normalized);

    case 'ROUND_90': {
      const floor = Math.floor(normalized);
      const target = Math.round((floor + 0.9) * 100) / 100;
      if (normalized <= target) {
        return target;
      }
      return Math.round((floor + 1.9) * 100) / 100;
    }

    case 'ROUND_99': {
      const floor = Math.floor(normalized);
      const target = Math.round((floor + 0.99) * 100) / 100;
      if (normalized <= target) {
        return target;
      }
      return Math.round((floor + 1.99) * 100) / 100;
    }

    case 'NONE':
    default:
      return normalized;
  }
}

/**
 * Finds the first matching active margin rule in priority order.
 * Cost range is half-open: cost_min <= cost < cost_max (10.00 belongs to "10–100", not "0–10").
 */
export function findMatchingMarginRule(
  cost: number | null | undefined,
  rules: MarginRuleItem[],
  context?: { brandId?: number | null; revenueGroupId?: number | null },
): MarginRuleItem | null {
  if (!rules || rules.length === 0) {
    return null;
  }

  // Filter out inactive rules and sort by priority ascending (lowest integer first)
  const activeRules = rules
    .filter((r) => r.is_active !== false)
    .slice()
    .sort((a, b) => a.priority - b.priority);

  return (
    activeRules.find((rule) => {
      // Brand check: if rule specifies brand_id, must match context. If null, matches any brand.
      if (rule.brand_id != null && rule.brand_id !== context?.brandId) {
        return false;
      }

      // Revenue group check: if rule specifies revenue_group_id, must match context. If null, wildcard.
      if (
        rule.revenue_group_id != null &&
        rule.revenue_group_id !== context?.revenueGroupId
      ) {
        return false;
      }

      // Cost range bounds check
      if (rule.cost_min != null) {
        if (cost == null || cost < rule.cost_min) {
          return false;
        }
      }
      if (rule.cost_max != null) {
        if (cost == null || cost >= rule.cost_max) {
          return false;
        }
      }

      return true;
    }) ?? null
  );
}

function roundCents(
  value: number | null | undefined,
): number | null | undefined {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.round(value * 100) / 100
    : value;
}

export interface RetailContext {
  brandId?: number | null;
  revenueGroupId?: number | null;
  /** VAT rate of the part's revenue group; prices are rounded on the gross price. */
  taxRatePercent?: number;
  /** The supplier UVP excludes VAT; by default it is the consumer price including VAT. */
  rrpIsNet?: boolean;
}

export interface RetailCalculation {
  /** Cost used for pricing, at unit price precision (4 decimals); rules match on whole cents. */
  cost: number | null;
  rule: MarginRuleItem | null;
  /** RRP: price taken from the supplier UVP; COST: cost plus markup; null: no price. */
  basis: 'RRP' | 'COST' | null;
  /** Net price before rounding (UVP or cost x (1 + markup)). */
  rawPrice: number | null;
  /** Price including VAT before rounding. */
  rawGross: number | null;
  /** Final net price, null if no price can be derived. */
  retail: number | null;
  /** Price including VAT the customer pays for one unit of `retail`. */
  retailGross: number | null;
}

/**
 * Rounds the gross price and returns the net price behind it. Some gross amounts
 * have no net price in whole cents (3.90 at 10 %); the next ending up is taken,
 * so that the customer price keeps the ending of the rule.
 */
function roundOnGross(
  rawNet: number,
  rawGross: number,
  strategy: MarginRounding,
  taxRate: number,
): { retail: number; retailGross: number } {
  if (strategy === 'NONE') {
    const retail = roundPrice(rawNet);
    return { retail, retailGross: grossFromNet(retail, taxRate) };
  }
  let target = roundPrice(rawGross, strategy);
  while (grossFromNet(netFromGross(target, taxRate), taxRate) !== target) {
    target = Math.round((target + 1) * 100) / 100;
  }
  return { retail: netFromGross(target, taxRate), retailGross: target };
}

type RawPrices = Pick<RetailCalculation, 'basis' | 'rawPrice' | 'rawGross'> & {
  rawPrice: number;
  rawGross: number;
};

/** Unrounded net and gross price of the matched rule, null if it has none. */
function rawPrices(
  cost: number | null | undefined,
  rrp: number | null | undefined,
  rule: MarginRuleItem,
  taxRate: number,
  rrpIsNet: boolean,
): RawPrices | null {
  // RRP Mode: if use_supplier_rrp is true
  if (rule.use_supplier_rrp) {
    if (rrp != null && !Number.isNaN(rrp) && rrp > 0) {
      return rrpIsNet
        ? { basis: 'RRP', rawPrice: rrp, rawGross: grossFromNet(rrp, taxRate) }
        : { basis: 'RRP', rawPrice: netFromGross(rrp, taxRate), rawGross: rrp };
    }
    // If no usable UVP provided, fallback to markup_percent ONLY if explicitly defined
    if (rule.markup_percent == null) {
      return null;
    }
  }

  // Markup Mode (or fallback from missing RRP with defined markup_percent)
  if (cost == null || Number.isNaN(cost) || cost <= 0) {
    return null;
  }
  const rawPrice = cost * (1 + (rule.markup_percent ?? 0) / 100);
  return {
    basis: 'COST',
    rawPrice,
    rawGross: rawPrice * (1 + taxRate / 100),
  };
}

/**
 * Pure calculation engine with the matched rule and the unrounded intermediate result.
 * Single source of truth for the price list import and the margin rule preview.
 *
 * Rules are matched in priority order (lowest integer priority first).
 * retail is null if no rule matches, if required cost is missing/non-positive,
 * or if a "use UVP" rule has no usable UVP and no fallback markup percent.
 */
export function calculateRetail(
  rawCost: number | null | undefined,
  rrp: number | null | undefined,
  rules: MarginRuleItem[],
  context?: RetailContext,
): RetailCalculation {
  // Rule ranges are in cents; the price is built from the cost as stored (AUT-3264).
  const cost =
    typeof rawCost === 'number' && Number.isFinite(rawCost)
      ? roundUnitPriceNumber(rawCost)
      : rawCost;
  const rule = findMatchingMarginRule(roundCents(cost), rules, context);
  const { taxRatePercent = 0, rrpIsNet = false } = context ?? {};
  const raw = rule
    ? rawPrices(cost, rrp, rule, taxRatePercent, rrpIsNet)
    : null;
  if (!rule || !raw) {
    return {
      cost: cost ?? null,
      rule,
      basis: null,
      rawPrice: null,
      rawGross: null,
      retail: null,
      retailGross: null,
    };
  }
  return {
    cost: cost ?? null,
    rule,
    ...raw,
    ...roundOnGross(
      raw.rawPrice,
      raw.rawGross,
      rule.rounding ?? 'NONE',
      taxRatePercent,
    ),
  };
}

/** Net retail price from cost and optional supplier RRP; null if no price can be derived. */
export function retailFromCost(
  cost: number | null | undefined,
  rrp: number | null | undefined,
  rules: MarginRuleItem[],
  context?: RetailContext,
): number | null {
  return calculateRetail(cost, rrp, rules, context).retail;
}
