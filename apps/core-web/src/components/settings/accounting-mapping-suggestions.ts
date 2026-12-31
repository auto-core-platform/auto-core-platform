import type { AccountingMappingRule, SourceCategoryDefinition } from '@/api/site-admin'

function sameCategory(rule: AccountingMappingRule, category: SourceCategoryDefinition): boolean {
  return (
    rule.sourceCategoryKey === category.key &&
    rule.taxMode === category.taxMode &&
    rule.taxRate === category.taxRate
  )
}

function currentAccount(rules: AccountingMappingRule[], category: SourceCategoryDefinition): string {
  return rules.find((rule) => sameCategory(rule, category))?.revenueAccount.trim() ?? ''
}

export function findCategoriesWithoutAccount(
  categories: SourceCategoryDefinition[],
  rules: AccountingMappingRule[],
): SourceCategoryDefinition[] {
  return categories.filter((category) => currentAccount(rules, category) === '')
}

export function countApplicableSuggestions(
  categories: SourceCategoryDefinition[],
  rules: AccountingMappingRule[],
): number {
  return findCategoriesWithoutAccount(categories, rules).filter(
    (category) => Boolean(category.suggestedRevenueAccount?.trim()),
  ).length
}

/** Fills only empty revenue accounts with the category suggestion; existing values stay untouched. */
export function applySuggestedRevenueAccounts(
  categories: SourceCategoryDefinition[],
  rules: AccountingMappingRule[],
): AccountingMappingRule[] {
  let next = rules
  for (const category of findCategoriesWithoutAccount(categories, rules)) {
    const suggestion = category.suggestedRevenueAccount?.trim()
    if (!suggestion) {
      continue
    }
    const existing = next.find((rule) => sameCategory(rule, category))
    const filled: AccountingMappingRule = existing
      ? { ...existing, revenueAccount: suggestion }
      : {
          sourceCategoryKey: category.key,
          sourceCategoryLabel: category.label,
          taxMode: category.taxMode,
          taxRate: category.taxRate,
          revenueAccount: suggestion,
          taxTreatment: 'automatic',
          buKey: null,
        }
    next = [...next.filter((rule) => rule !== existing), filled]
  }
  return next
}

/** Required rows with their optional extra-rate rows placed right after the category they belong to. */
export function mergeOptionalCategories(
  required: SourceCategoryDefinition[],
  optional: SourceCategoryDefinition[],
): SourceCategoryDefinition[] {
  const extrasFor = (key: string) => optional.filter((category) => category.key === key)
  const seen = new Set<string>()
  const merged: SourceCategoryDefinition[] = []
  for (const category of required) {
    merged.push(category)
    if (!seen.has(category.key)) {
      seen.add(category.key)
      merged.push(...extrasFor(category.key))
    }
  }
  return merged
}

/** Optional rows without a required row of the same key: a group of their own, the tax-free cases first. */
export function standaloneOptionalCategories(
  required: SourceCategoryDefinition[],
  optional: SourceCategoryDefinition[],
): SourceCategoryDefinition[] {
  const standalone = optional.filter((category) => !required.some((candidate) => candidate.key === category.key))
  const isTaxCase = (category: SourceCategoryDefinition) => category.key.startsWith('tax_case:')
  return [...standalone.filter(isTaxCase), ...standalone.filter((category) => !isTaxCase(category))]
}

export function isSameCategory(a: SourceCategoryDefinition, b: SourceCategoryDefinition): boolean {
  return a.key === b.key && a.taxMode === b.taxMode && a.taxRate === b.taxRate
}
