import { useTranslation } from 'react-i18next'

import type { WarrantyApproval } from '@/api/types'
import { CardSkeleton } from '@/components/ui/skeleton-presets'
import { getErrorMessage } from '@/lib/error-utils'
import { ApprovalCard, type ApprovalCardProps } from './ApprovalCard'

type ApprovalListProps = Omit<ApprovalCardProps, 'approval' | 'previous'> & {
  approvals: WarrantyApproval[]
  isLoading: boolean
  error: unknown
}

/** The requests of the order, or why none can be shown. */
export function ApprovalList({ approvals, isLoading, error, ...card }: ApprovalListProps) {
  const { t } = useTranslation('workshop')
  if (error) {
    return (
      <p role="alert" className="text-sm text-destructive">
        {getErrorMessage(error, t('warranty.approval.loadError'))}
      </p>
    )
  }
  if (isLoading) return <CardSkeleton />
  if (approvals.length === 0) {
    return (
      <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
        {t('warranty.approval.empty')}
      </p>
    )
  }
  return (
    <ul className="space-y-3">
      {approvals.map((approval) => (
        <ApprovalCard
          key={approval.id}
          {...card}
          approval={approval}
          previous={approvals.find((item) => item.id === approval.previousRequestId)}
        />
      ))}
    </ul>
  )
}
