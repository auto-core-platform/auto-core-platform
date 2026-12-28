import type { TFunction } from 'i18next'

import type { WorkshopEstimate, WorkshopEstimateVersionSummary } from '@/api/workshop-estimates'
import { formatEstimateMoney } from '@/features/workshop/workshop-estimate-decision'

/** AUT-3878: the sent version the customer still has to answer, when the order no longer matches it. */
export function changedSentVersion(estimate: WorkshopEstimate | null): WorkshopEstimateVersionSummary | null {
  return estimate?.versions.find((version) => version.changed_since_send) ?? null
}

/** "Changed since sending", with both totals, or only the sent one when lines changed at the same total. */
export function sentChangeText(t: TFunction<'workshop'>, version: WorkshopEstimateVersionSummary): string | null {
  const change = version.changed_since_send
  if (!change) return null
  const sent = formatEstimateMoney(version.total_gross)
  if (change.current_total_gross === version.total_gross) return t('estimateCard.sentChange.sameTotal', { sent })
  return t('estimateCard.sentChange.total', { sent, current: formatEstimateMoney(change.current_total_gross) })
}
