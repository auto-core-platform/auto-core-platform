import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import type { WorkshopEstimate } from '@/api/workshop-estimates'
import { canManageWorkshopEstimates } from '@/features/workshop/workshop-estimate-permissions'
import { formatEstimateMoney } from '@/features/workshop/workshop-estimate-decision'
import { formatEstimateDeviation } from '@/pages/workshop/EstimateDeviationCell'
import { BudgetFrame } from '@/components/document/BudgetFrame'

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
 * told the current total, ADR-0025 §1); otherwise it is neutral. Never blocks anything. Thin wrapper around `BudgetFrame`.
 */
export function EstimateCostFrame({ estimate }: { estimate: WorkshopEstimate | null }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  if (!estimate || !canManageWorkshopEstimates(access)) return null
  const approved = approvedTotalOf(estimate)
  const current = estimate.current_total_gross
  if (approved === null || current == null) {
    return (
      <BudgetFrame
        testId='cost-frame'
        title={t('costFrame.title')}
        approvedLabel={t('costFrame.approved')}
        currentLabel={t('costFrame.current')}
        differenceLabel={t('costFrame.difference')}
        emptyText={t('costFrame.noApproval')}
        values={null}
      />
    )
  }
  const deviates = estimate.deviates === true
  return (
    <BudgetFrame
      testId='cost-frame'
      title={t('costFrame.title')}
      approvedLabel={t('costFrame.approved')}
      currentLabel={t('costFrame.current')}
      differenceLabel={t('costFrame.difference')}
      tone={deviates ? 'warning' : 'neutral'}
      emptyText={t('costFrame.noApproval')}
      note={t('costFrame.grossNote')}
      values={{
        approved: { text: formatEstimateMoney(approved), amount: Number(approved) },
        current: { text: formatEstimateMoney(current), amount: Number(current) },
        differenceText: signedMoney(current, approved),
        differenceDetail: estimate.deviation_pct == null ? undefined : formatEstimateDeviation(estimate.deviation_pct),
      }}
    />
  )
}
