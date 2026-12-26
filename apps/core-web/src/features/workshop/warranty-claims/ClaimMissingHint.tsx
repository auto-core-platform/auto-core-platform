import { useTranslation } from 'react-i18next'

import { useOrderCostBearers } from '@/api/order-cost-bearers'
import type { WorkshopOrder } from '@/api/types'
import { useAccess } from '@/access/use-access'
import { canOpenBackOfficeDetail } from '@/features/actions/action-role-predicates'
import { costBearerSignature } from '@/pages/workshop/components/cost-bearer-view'

/** AUT-4656: before billing, says that warranty lines have no claim. It never blocks. */
export function ClaimMissingHint({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  const canRead = canOpenBackOfficeDetail(useAccess())
  const needed =
    canRead &&
    (order.tasks ?? []).some((task) =>
      (task.lineItems ?? []).some((line) => (line.costBearer ?? task.cost_bearer) === 'WARRANTY'),
    )
  const { data } = useOrderCostBearers(order.id, needed ? costBearerSignature(order, null) : '', needed)
  const count = needed ? (data?.warranty_lines_without_claim ?? 0) : 0
  if (count === 0) return null
  return (
    <p role="status" className="text-sm font-medium text-warning" data-testid="claim-missing-hint">
      {t('warranty.billing.linesWithoutClaim', { count })}
    </p>
  )
}
