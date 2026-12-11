import type { MarginRule } from '@prisma/client';
import type { MarginRuleItem } from './retail-from-cost.util.js';

function decimalToNumber(value: MarginRule['cost_min']): number | null {
  return value == null ? null : Number(value);
}

/** Maps stored margin rules to the items the retail price engine takes (import and suggestion share it). */
export function toMarginRuleItems(
  rules: Pick<
    MarginRule,
    | 'id'
    | 'priority'
    | 'brand_id'
    | 'revenue_group_id'
    | 'cost_min'
    | 'cost_max'
    | 'markup_percent'
    | 'use_supplier_rrp'
    | 'rounding'
    | 'is_active'
  >[],
): MarginRuleItem[] {
  return rules.map((rule) => ({
    ...rule,
    cost_min: decimalToNumber(rule.cost_min),
    cost_max: decimalToNumber(rule.cost_max),
    markup_percent: decimalToNumber(rule.markup_percent),
  }));
}
