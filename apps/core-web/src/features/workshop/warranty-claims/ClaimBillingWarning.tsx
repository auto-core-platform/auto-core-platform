import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { can } from '@/access/access'
import type { WorkshopOrder } from '@/api/types'
import { useFinanceSettings } from '@/api/useFinance'
import { useWarrantyClaims } from '@/api/warranty-claims'
import { Button } from '@/components/ui/button'
import { useActionAccess } from '@/features/actions/use-action-access'
import { WARRANTY_CLAIM_SEARCH_PARAM } from '@/features/actions/warranty-claim-actions'
import { ClaimDifference } from './ClaimDifference'
import { findClaimBillingIssues, findPartialClaims } from './claim-billing'
import { formatEur, warrantyClaimTypeLabel } from './warranty-claim-form'

const ISSUE_KEYS = {
  open: 'warranty.billing.issueOpen',
  approved: 'warranty.billing.issueApproved',
  rejected: 'warranty.billing.issueRejected',
} as const

/** AUT-4204: before billing, names every task whose payer does not fit its warranty claim. */
export function ClaimBillingWarning({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation(['workshop', 'enums'])
  const allowed = can(useActionAccess(), 'warranty_claim.read')
  const claims = useWarrantyClaims(allowed ? order.id : '')
  const hasClaims = (claims.data?.data?.length ?? 0) > 0
  const settings = useFinanceSettings(undefined, { enabled: hasClaims })

  if (claims.isError || settings.isError) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
        <span>{t('workshop:warranty.billing.checkFailed')}</span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11"
          data-action-exempt="ui-state"
          onClick={() => void Promise.all([claims.refetch(), settings.refetch()])}
        >
          {t('workshop:warranty.billing.retry')}
        </Button>
      </div>
    )
  }
  if (!claims.data?.data || !settings.data) return null

  const billing = {
    tasks: order.tasks ?? [],
    claims: claims.data.data,
    splitEnabled: settings.data.split_invoicing_enabled === true,
    order,
  }
  const issues = findClaimBillingIssues(billing)
  const partialClaims = findPartialClaims(billing)
  if (issues.length === 0 && partialClaims.length === 0) return null

  const reviewLink = (claimId: string) => (
    <Link
      to={`/workshop/orders/${order.id}/garantie-kulanz?${WARRANTY_CLAIM_SEARCH_PARAM}=${claimId}`}
      className="inline-flex min-h-11 items-center font-medium underline underline-offset-4"
    >
      {t('workshop:warranty.billing.review')}
    </Link>
  )

  return (
    <div role="alert" className="space-y-2 rounded-md border border-warning px-4 py-3 text-sm" data-testid="claim-billing-warning">
      <p className="font-semibold">{t('workshop:warranty.billing.warningTitle')}</p>
      <ul className="space-y-1">
        {issues.map((issue) => (
          <li key={issue.key} className="flex flex-wrap items-center gap-x-3">
            <span>
              {issue.taskTitle} · <span className="tabular-nums">{formatEur(issue.amountCents / 100)}</span> ·{' '}
              {t(`workshop:${ISSUE_KEYS[issue.kind]}`, { payer: t(`enums:costBearer.${issue.payer}`) })}
            </span>
            {reviewLink(issue.claimId)}
          </li>
        ))}
        {partialClaims.map((claim) => (
          <li key={claim.id} className="flex flex-wrap items-center gap-x-3">
            <div>
              <span className="font-medium">{warrantyClaimTypeLabel(claim.type)}</span>
              <ClaimDifference claim={claim} notSplit />
            </div>
            {reviewLink(claim.id)}
          </li>
        ))}
      </ul>
    </div>
  )
}
