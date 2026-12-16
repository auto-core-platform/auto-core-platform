import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import type { WorkshopEstimate } from '@/api/workshop-estimates'
import { canManageWorkshopEstimates } from '@/features/workshop/workshop-estimate-permissions'
import { formatEstimateMoney } from '@/features/workshop/workshop-estimate-decision'
import { formatEstimateDeviation } from '@/pages/workshop/EstimateDeviationCell'
import { cn } from '@/lib/utils'

/** The approved version of the estimate, which the order total is measured against. */
function approvedTotalOf(estimate: WorkshopEstimate): string | null {
  const approved = [...estimate.versions].reverse().find((version) => version.status === 'APPROVED')
  return approved?.total_gross ?? null
}

function signedMoney(current: string, approved: string): string {
  const diff = Number(current) - Number(approved)
  return `${diff > 0 ? '+' : ''}${formatEstimateMoney(diff.toFixed(2))}`
}

/**
 * Kostenrahmen (AUT-2719): approved gross total, current gross total and the difference, always visible to the advisor.
 * The difference is a warning exactly when the estimates list flags the order (over the threshold and the customer not
 * told the current total, ADR-0025 §1); otherwise it is a neutral line. Never blocks anything.
 */
export function EstimateCostFrame({ estimate }: { estimate: WorkshopEstimate | null }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  if (!estimate || !canManageWorkshopEstimates(access)) return null
  const approved = approvedTotalOf(estimate)
  const current = estimate.current_total_gross
  if (approved === null || current == null) {
    return (
      <p className='text-sm text-muted-foreground' data-testid='cost-frame-none'>
        {t('costFrame.noApproval')}
      </p>
    )
  }
  const deviates = estimate.deviates === true
  const deviation = estimate.deviation_pct == null ? '' : ` (${formatEstimateDeviation(estimate.deviation_pct)})`
  return (
    <section aria-labelledby='cost-frame-title' className='rounded-md border p-3' data-testid='cost-frame'>
      <h3 id='cost-frame-title' className='mb-2 text-sm font-semibold'>
        {t('costFrame.title')}
      </h3>
      <dl className='grid grid-cols-1 gap-2 text-sm sm:grid-cols-3'>
        <div>
          <dt className='text-muted-foreground'>{t('costFrame.approved')}</dt>
          <dd className='font-medium tabular-nums' data-testid='cost-frame-approved'>{formatEstimateMoney(approved)}</dd>
        </div>
        <div>
          <dt className='text-muted-foreground'>{t('costFrame.current')}</dt>
          <dd className='font-medium tabular-nums' data-testid='cost-frame-current'>{formatEstimateMoney(current)}</dd>
        </div>
        <div>
          <dt className='text-muted-foreground'>{t('costFrame.difference')}</dt>
          <dd
            className={cn('font-medium tabular-nums', deviates && 'text-warning')}
            data-testid='cost-frame-difference'
            data-tone={deviates ? 'warning' : 'neutral'}
          >
            {signedMoney(current, approved)}
            {deviation}
          </dd>
        </div>
      </dl>
      <p className='mt-2 text-xs text-muted-foreground'>{t('costFrame.grossNote')}</p>
    </section>
  )
}
