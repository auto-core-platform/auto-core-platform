import { useId, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { invoiceCollectiveIssueAction } from '@/features/actions/invoice-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { useStableRun } from '@/features/actions/use-stable-run'
import type { CollectiveInvoiceRun } from './use-collective-invoice-run'

type Props = { run: CollectiveInvoiceRun; selectedCount: number; onIssue: () => void }

/** Issues the ticked rows, or sends the rows without an answer again; also offered in Cmd+K. */
export function CollectiveOverviewIssueBar({ run, selectedCount, onIssue }: Props) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const reasonId = useId()
  const { busy, items } = run
  const resends = run.hasOpen && !busy
  const reason = busy || resends || selectedCount > 0 ? null : t('invoices.collective.overview.noneSelected')
  const issuable = !busy && reason === null
  const count = busy ? items.length : selectedCount
  const openIssue = useStableRun(() => (resends ? void run.resend() : onIssue()))
  const context = useMemo(() => ({ openIssue }), [openIssue])
  const record = useMemo(() => ({ issuable }), [issuable])
  const action = useMemo(() => invoiceCollectiveIssueAction(t, resends), [t, resends])
  const definitions = useMemo(() => [action], [action])
  usePublishPageActions(definitions, record, context, access)

  return (
    <div>
      <RegistryActionButton
        className="min-h-11 w-full sm:w-auto"
        variant="default"
        action={action}
        record={record}
        runContext={context}
        access={access}
        label={resends ? t('invoices.collective.resend') : t('invoices.collective.overview.issueSelected', { count })}
        loading={busy}
        whenUnavailable="disable"
        aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
      />
      <DisabledReason id={reasonId} reason={reason} className="mt-1" />
    </div>
  )
}
