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

export interface RetailCalculation {
  /** Cost used for matching and pricing, rounded to whole cents. */
  cost: number | null;
  rule: MarginRuleItem | null;
  /** RRP: price taken from the supplier UVP; COST: cost plus markup; null: no price. */
  basis: 'RRP' | 'COST' | null;
  /** Price before rounding (UVP or cost x (1 + markup)). */
  rawPrice: number | null;
  /** Final price after rounding, null if no price can be derived. */
  retail: number | null;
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
  context?: { brandId?: number | null; revenueGroupId?: number | null },
): RetailCalculation {
  // Costs are matched and priced at whole cents, like the price list import stores them.
  const cost = roundCents(rawCost);
  const rule = findMatchingMarginRule(cost, rules, context);
  const none: RetailCalculation = {
    cost: cost ?? null,
    rule,
    basis: null,
    rawPrice: null,
    retail: null,
  };
  if (!rule) {
    return none;
  }

  const rounding = rule.rounding ?? 'NONE';

  // RRP Mode: if use_supplier_rrp is true
  if (rule.use_supplier_rrp) {
    if (rrp != null && !Number.isNaN(rrp) && rrp > 0) {
      return {
        cost: cost ?? null,
        rule,
        basis: 'RRP',
        rawPrice: rrp,
        retail: roundPrice(rrp, rounding),
      };
    }
    // If no usable UVP provided, fallback to markup_percent ONLY if explicitly defined
    if (rule.markup_percent == null) {
      return none;
    }
  }

  // Markup Mode (or fallback from missing RRP with defined markup_percent)
  if (cost == null || Number.isNaN(cost) || cost <= 0) {
    return none;
  }

  const rawPrice = cost * (1 + (rule.markup_percent ?? 0) / 100);
  return {
    cost,
    rule,
    basis: 'COST',
    rawPrice,
    retail: roundPrice(rawPrice, rounding),
  };
}

/** Retail price from cost and optional supplier RRP; null if no price can be derived. */
export function retailFromCost(
  cost: number | null | undefined,
  rrp: number | null | undefined,
  rules: MarginRuleItem[],
  context?: { brandId?: number | null; revenueGroupId?: number | null },
): number | null {
  return calculateRetail(cost, rrp, rules, context).retail;
}
