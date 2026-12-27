import { formatTaxRatePercent } from '@/lib/format/display'

/** Translates the fixed source categories; revenue group names stay as stored. */
export type CategoryLabel = (category: { key: string; label: string }) => string

export type MappingRuleChange = { key: string; label: string; before: string | null; after: string | null }

type Rule = {
  sourceCategoryKey?: string
  sourceCategoryLabel?: string
  taxMode?: string
  taxRate?: string
  revenueAccount?: string
  buKey?: string | null
}

/** Older profiles store "20", every save writes "20.00" (as `normalizeAccountingTaxRate` in the API). */
function rateKey(rate: string | undefined): string {
  const parsed = Number(rate)
  return rate?.trim() && Number.isFinite(parsed) ? parsed.toFixed(2) : String(rate).trim()
}

function rulesByKey(value: unknown): Map<string, Rule> {
  const rules = Array.isArray(value) ? (value as Rule[]) : []
  return new Map(rules.map((rule) => [`${rule.sourceCategoryKey}|${rule.taxMode}|${rateKey(rule.taxRate)}`, rule]))
}

function account(rule: Rule | undefined): string | null {
  if (!rule?.revenueAccount) return null
  return rule.buKey ? `${rule.revenueAccount} · BU ${rule.buKey}` : rule.revenueAccount
}

/** AUT-3498: the changed account mappings of an accounting profile, one per category and tax rate ("Reifen 20 %"). */
export function mappingRuleChanges(
  before: unknown,
  after: unknown,
  language: string,
  categoryLabel: CategoryLabel,
): MappingRuleChange[] {
  const previous = rulesByKey(before)
  const next = rulesByKey(after)
  return [...new Set([...previous.keys(), ...next.keys()])].flatMap((key) => {
    const rule = next.get(key) ?? previous.get(key)
    const change = { before: account(previous.get(key)), after: account(next.get(key)) }
    if (!rule || change.before === change.after) return []
    const rate = rule.taxRate ? formatTaxRatePercent(rule.taxRate, language) : ''
    const name = categoryLabel({ key: rule.sourceCategoryKey ?? '', label: rule.sourceCategoryLabel ?? '' })
    return [{ key, label: [name, rate].filter(Boolean).join(' '), ...change }]
  })
}
