import { useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { fetchWorkshopOrderEstimate, workshopEstimateKeys, type WorkshopEstimate } from '@/api/workshop-estimates'
import type { WorkshopOrder } from '@/api/types'
import { approvedTotalOf } from './estimate-over-approval'
import { canManageWorkshopEstimates } from './workshop-estimate-permissions'
import { formatCurrency } from '@/lib/utils'

function lineSizes(order: WorkshopOrder): Map<string, number> {
  return new Map(
    (order.tasks ?? []).flatMap((task) =>
      (task.lineItems ?? []).map((line) => [line.id, (line.qty ?? 0) * (line.unitPrice ?? 0)] as const),
    ),
  )
}

/** A position was added, or one got more expensive. */
function grew(before: Map<string, number>, after: Map<string, number>): boolean {
  return [...after].some(([id, size]) => size > (before.get(id) ?? -1))
}

/** The warning to show for the estimate as it is now, or null when the customer need not be told. */
export function extraWorkWarningOf(estimate: WorkshopEstimate): 'overThreshold' | 'newWork' | null {
  const warning = estimate.overrun_warning
  if (!warning?.requires_customer_notice) return null
  if (warning.total_over_threshold) return 'overThreshold'
  return warning.new_work_lines ? 'newWork' : null
}

/**
 * AUT-3871: warns as soon as a position takes the order to the threshold or adds work the approval did not contain,
 * whichever way it was added. Waiting until completion would lose the claim to the extra cost.
 */
export function useExtraWorkWarning(order: WorkshopOrder): void {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const queryClient = useQueryClient()
  const enabled = canManageWorkshopEstimates(access)
  const seen = useRef({ orderId: order.id, lines: lineSizes(order) })

  useEffect(() => {
    const before = seen.current
    const lines = lineSizes(order)
    seen.current = { orderId: order.id, lines }
    if (!enabled || before.orderId !== order.id || !grew(before.lines, lines)) return
    void queryClient
      .fetchQuery({
        queryKey: workshopEstimateKeys.order(order.id),
        queryFn: () => fetchWorkshopOrderEstimate(order.id),
        staleTime: 0,
      })
      .then((estimate) => {
        const kind = estimate ? extraWorkWarningOf(estimate) : null
        if (!estimate || !kind) return
        const over = Number(estimate.current_total_gross) - Number(approvedTotalOf(estimate))
        toast.warning(t(`extraWork.warning.${kind}`, { amount: formatCurrency(over) }), {
          id: `extra-work-${order.id}`,
          description: t('extraWork.warning.action'),
          duration: 10_000,
        })
      })
      // The estimate card shows its own load error.
      .catch(() => undefined)
  }, [order, enabled, queryClient, t])
}
