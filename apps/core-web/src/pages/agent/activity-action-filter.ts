import type { TFunction } from 'i18next'
import knownActionTypes from './known-action-types.json'
import { MCP_ACTION_ALIASES, resolveActionLabel } from './agent-action-label'

/** Types the web labels that no backend list names (kept next to the mirrored backend list). */
export const WEB_ONLY_ACTION_TYPES = [
  'invoice.issue',
  'sales_order.apply_discount',
  'payment.refund_customer',
]

/** Option value for every row shown under the generic title. */
export const OTHER_ACTIONS_VALUE = 'OTHER'

export type ActivityActionOption = {
  value: string
  label: string
  codes: string[]
}

export type ActivityActionParams = {
  actionTypes?: string
  excludeActionTypes?: string
}

const titledCodes = (): string[] => [
  ...knownActionTypes,
  ...WEB_ONLY_ACTION_TYPES,
  ...MCP_ACTION_ALIASES.keys(),
]

/** One option per title shown in the table, sorted by title, with every logged code behind it. */
export function buildActivityActionOptions(t: TFunction<'agent'>): ActivityActionOption[] {
  const byLabel = new Map<string, string[]>()
  for (const code of titledCodes()) {
    const label = resolveActionLabel(t, code)
    byLabel.set(label, [...(byLabel.get(label) ?? []), code])
  }
  const options = [...byLabel]
    .map(([label, codes]) => ({ value: codes[0], label, codes }))
    .sort((a, b) => a.label.localeCompare(b.label))
  return [
    ...options,
    { value: OTHER_ACTIONS_VALUE, label: resolveActionLabel(t, ''), codes: [] },
  ]
}

/** API filter of the selected option; nothing for "all actions". */
export function resolveActivityActionParams(
  value: string,
  options: ActivityActionOption[],
): ActivityActionParams {
  if (value === OTHER_ACTIONS_VALUE) {
    return { excludeActionTypes: titledCodes().join(',') }
  }
  const option = options.find((entry) => entry.value === value)
  return option ? { actionTypes: option.codes.join(',') } : {}
}
