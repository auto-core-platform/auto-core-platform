import type { PartsPriceRule } from '@/api/parts-pricing'
import { parseDecimalInput } from '@/lib/decimal-input'

/** A rule as the dialog holds it: every field as the text the user sees. */
export type RuleForm = {
  key: string
  id?: string
  name: string
  brandId: string
  partsGroupId: string
  basis: PartsPriceRule['basis']
  priceListId: string
  markup: string
  discount: string
  rangeBasis: '' | 'SALES' | 'COST'
  rangeMin: string
  rangeMax: string
  validFrom: string
  validTo: string
  /** Not editable here; kept so that saving does not drop an imported condition. */
  revenueGroupId: number | null
}

export function emptyRule(key: string): RuleForm {
  return {
    key,
    name: '',
    brandId: '',
    partsGroupId: '',
    basis: 'SALES_PRICE',
    priceListId: '',
    markup: '',
    discount: '',
    rangeBasis: '',
    rangeMin: '',
    rangeMax: '',
    validFrom: '',
    validTo: '',
    revenueGroupId: null,
  }
}

const text = (value: string | number | null | undefined) => (value == null ? '' : String(value))

export function ruleToForm(rule: PartsPriceRule): RuleForm {
  return {
    key: rule.id ?? String(rule.sequence),
    id: rule.id,
    name: rule.name,
    brandId: text(rule.brand_id),
    partsGroupId: text(rule.parts_group_id),
    basis: rule.basis,
    priceListId: text(rule.price_list_id),
    markup: rule.markup_percent ? String(rule.markup_percent) : '',
    discount: rule.discount_percent ? String(rule.discount_percent) : '',
    rangeBasis: (rule.range_basis ?? '') as RuleForm['rangeBasis'],
    rangeMin: text(rule.range_min),
    rangeMax: text(rule.range_max),
    validFrom: (rule.valid_from ?? '').slice(0, 10),
    validTo: (rule.valid_to ?? '').slice(0, 10),
    revenueGroupId: rule.revenue_group_id ?? null,
  }
}

/** Empty = the fallback; text that is no number = null. */
function numberOr<T>(value: string, fallback: T): number | T | null {
  if (!value.trim()) return fallback
  return parseDecimalInput(value)
}

function ruleNumbers(rule: RuleForm) {
  return {
    markup: numberOr(rule.markup, 0),
    discount: numberOr(rule.discount, 0),
    min: numberOr(rule.rangeMin, undefined),
    max: numberOr(rule.rangeMax, undefined),
  }
}

function isComplete(rule: RuleForm): boolean {
  const numbers = Object.values(ruleNumbers(rule))
  const validNumbers = numbers.every((value) => value === undefined || (value !== null && value >= 0))
  const listChosen = rule.basis !== 'PRICE_LIST' || rule.priceListId !== ''
  return rule.name.trim() !== '' && listChosen && validNumbers
}

function ruleConditions(rule: RuleForm) {
  return {
    brand_id: rule.brandId ? Number(rule.brandId) : null,
    parts_group_id: rule.partsGroupId || null,
    revenue_group_id: rule.revenueGroupId,
    range_basis: rule.rangeBasis || null,
    valid_from: rule.validFrom || null,
    valid_to: rule.validTo || null,
  }
}

/** The rules in their shown order as the API takes them; null when a rule is incomplete. */
export function rulesToPayload(rules: readonly RuleForm[]): PartsPriceRule[] | null {
  if (!rules.every(isComplete)) return null
  return rules.map((rule, index) => {
    const numbers = ruleNumbers(rule)
    return {
      ...(rule.id ? { id: rule.id } : {}),
      ...ruleConditions(rule),
      sequence: (index + 1) * 10,
      name: rule.name.trim(),
      basis: rule.basis,
      price_list_id: rule.basis === 'PRICE_LIST' ? rule.priceListId : null,
      markup_percent: numbers.markup ?? 0,
      discount_percent: numbers.discount ?? 0,
      range_min: numbers.min ?? null,
      range_max: numbers.max ?? null,
    }
  }) as PartsPriceRule[]
}

/** The list with the rule at `index` moved one place up or down. */
export function moveRule(rules: readonly RuleForm[], index: number, step: -1 | 1): RuleForm[] {
  const target = index + step
  const next = [...rules]
  if (target < 0 || target >= next.length) return next
  ;[next[index], next[target]] = [next[target], next[index]]
  return next
}
