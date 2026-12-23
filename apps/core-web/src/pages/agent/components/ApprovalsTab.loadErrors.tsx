import { useTranslation } from 'react-i18next'

import { DESTRUCTIVE, WARNING } from '@/components/status/status-class-map'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { useApprovalInbox } from './use-approval-inbox'

/** A failed part of the inbox with its own retry. */
function LoadErrorNotice({
  tone,
  message,
  onRetry,
  testId,
}: {
  tone: 'destructive' | 'warning'
  message: string
  onRetry: () => void
  testId: string
}) {
  const { t } = useTranslation('agent')
  const destructive = tone === 'destructive'
  return (
    <div
      className={cn('rounded-lg border text-center', destructive ? DESTRUCTIVE : WARNING, destructive ? 'p-6' : 'p-4')}
      data-testid={testId}
    >
      <p className="text-sm font-medium">{message}</p>
      <Button
        data-action-exempt="ui-state"
        type="button"
        variant="outline"
        size="sm"
        onClick={onRetry}
        className={cn(
          'mt-3 hover:bg-muted',
          destructive ? 'border-destructive/40 text-destructive' : 'border-warning/40 text-warning',
        )}
      >
        {t('common.retry')}
      </Button>
    </div>
  )
}

/** Load errors of the inbox: the whole list, the next triage page or the proposal details. */
export function InboxLoadErrors({
  pendingOnly,
  inbox,
  onRefetch,
}: {
  pendingOnly: boolean
  inbox: ReturnType<typeof useApprovalInbox>
  onRefetch: () => void
}) {
  const { t } = useTranslation('agent')
  const partial = pendingOnly && !inbox.triageError
  return (
    <>
      {inbox.isError && (
        <LoadErrorNotice
          tone="destructive"
          message={pendingOnly ? t('approvals.triageLoadError') : t('common.error')}
          onRetry={onRefetch}
          testId="approvals-error-state"
        />
      )}
      {partial && inbox.triagePageError && (
        <LoadErrorNotice
          tone="warning"
          message={t('approvals.triagePageLoadError')}
          onRetry={() => void inbox.fetchMoreTriage()}
          testId="approvals-triage-page-error-state"
        />
      )}
      {partial && inbox.proposalsError && (
        <LoadErrorNotice
          tone="warning"
          message={t('approvals.proposalsLoadError')}
          onRetry={() => void inbox.refetchProposals()}
          testId="approvals-proposals-error-state"
        />
      )}
    </>
  )
}
