import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { can } from '@/access/access'
import type { WorkshopOrder } from '@/api/types'
import { useWarrantyApprovals } from '@/api/warranty-approvals'
import { Button } from '@/components/ui/button'
import { useActionAccess } from '@/features/actions/use-action-access'
import { ApprovalSummary } from './ApprovalSummary'

/** AUT-4582: on the order, before billing: missing answers, validity, the maximum and who pays what. */
export function ApprovalOrderNotice({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  const allowed = can(useActionAccess(), 'warranty_claim.read')
  const approvals = useWarrantyApprovals(allowed ? order.id : '', order)

  if (approvals.isError) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
        <span>{t('warranty.approval.loadError')}</span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11"
          data-action-exempt="ui-state"
          onClick={() => void approvals.refetch()}
        >
          {t('warranty.billing.retry')}
        </Button>
      </div>
    )
  }
  if (order.status === 'INVOICED' || order.status === 'CANCELLED') return null
  const shown = (approvals.data?.data ?? []).filter(
    (approval) => !approval.superseded && (approval.hints.length > 0 || approval.proposal !== null),
  )
  if (shown.length === 0) return null

  return (
    <div className="space-y-2 rounded-md border border-warning px-4 py-3 text-sm" data-testid="approval-order-notice">
      <p className="font-semibold">{t('warranty.approval.title')}</p>
      {shown.map((approval) => (
        <ApprovalSummary key={approval.id} approval={approval} />
      ))}
      <Link
        to={`/workshop/orders/${order.id}/garantie-kulanz`}
        className="inline-flex min-h-11 items-center font-medium underline underline-offset-4"
      >
        {t('warranty.approval.open')}
      </Link>
    </div>
  )
}
