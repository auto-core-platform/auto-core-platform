import type { MarginRule } from '@prisma/client';
import type { MarginRuleItem } from './retail-from-cost.util.js';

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
    id: rule.id,
    priority: rule.priority,
    brand_id: rule.brand_id,
    revenue_group_id: rule.revenue_group_id,
    cost_min: rule.cost_min != null ? Number(rule.cost_min) : null,
    cost_max: rule.cost_max != null ? Number(rule.cost_max) : null,
    markup_percent:
      rule.markup_percent != null ? Number(rule.markup_percent) : null,
    use_supplier_rrp: rule.use_supplier_rrp,
    rounding: rule.rounding,
    is_active: rule.is_active,
  }));
}
