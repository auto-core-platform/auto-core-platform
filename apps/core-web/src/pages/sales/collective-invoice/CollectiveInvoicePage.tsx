import { useId, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router-dom'
import { can } from '@/access/access'
import { canOverridePayerReferences } from '@/access/legacy-roles'
import { useAccess } from '@/access/use-access'
import { useAuthSession } from '@/api/auth-session'
import {
  useCollectiveInvoicePreview,
  type CollectivePreviewPart as Part,
  type CollectiveInvoicePreview,
  type CollectiveInvoiceSelection,
} from '@/api/collective-invoice'
import { useCustomerBlockOverrideDraft } from '@/components/customers/CustomerBlockOverrideControl'
import type { DocumentNotice } from '@/components/document/DocumentNotices'
import { RecordPage, type PageFact } from '@/components/page/RecordPage'
import { RecordState } from '@/components/page/RecordState'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DisabledReason } from '@/components/ui/disabled-reason'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { invoiceCollectiveIssueAction } from '@/features/actions/invoice-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { useStableRun } from '@/features/actions/use-stable-run'
import { usePageBreadcrumbs } from '@/hooks/usePageBreadcrumbs'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatIsoMonth } from '@/lib/format/display'
import { issueReasonOf } from './collective-invoice-reason'
import { CollectiveInvoiceConfirmDialog } from './CollectiveInvoiceConfirmDialog'
import { CollectiveInvoicePart, usePartAmounts } from './CollectiveInvoicePart'
import { OldMonthNotice } from './OldMonthNotice'
import { useCollectiveInvoiceIssue, type CollectiveInvoiceIssue } from './use-collective-invoice-issue'

const DELIVERED_LIST = `${APP_ROUTE_PATHS.salesInvoices}?view=delivered`

/** What the link names, or null when a part of it is missing. */
function useSelection(): CollectiveInvoiceSelection | null {
  const [params] = useSearchParams()
  const recipientCustomerId = params.get('customer')
  const siteId = params.get('site')
  const month = params.get('month')
  return useMemo(
    () => (recipientCustomerId && siteId && month ? { recipientCustomerId, siteId, month } : null),
    [recipientCustomerId, siteId, month],
  )
}

/** Back to the list the user came from: the overview names its company in the link. */
function useBack(): { to: string; label: string } {
  const { t } = useTranslation('sales')
  const [params] = useSearchParams()
  const company = params.get('company')
  if (!company) return { to: DELIVERED_LIST, label: t('invoices.collective.back') }
  const overview = new URLSearchParams({ company, month: params.get('month') ?? '' })
  return { to: `${APP_ROUTE_PATHS.collectiveInvoices}?${overview}`, label: t('invoices.collective.backToMonth') }
}

/** The button of one part, or of the request that waits for its answer. */
function IssueButton({ onOpen, reason, label, describedBy, main }: { onOpen: () => void; reason: string | null; label?: string; describedBy?: string; main?: boolean }) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  return (
    <RegistryActionButton
      action={invoiceCollectiveIssueAction(t)}
      record={{ issuable: reason === null }}
      runContext={{ openIssue: onOpen }}
      access={access}
      label={label}
      variant={main ? 'default' : 'outline'}
      whenUnavailable="disable"
      className="h-auto min-h-10 max-w-full whitespace-normal max-sm:min-h-11"
      aria-describedby={describedBy}
    />
  )
}

function PartAction({ onOpen, reason }: { onOpen: () => void; reason: string | null }) {
  const id = useId()
  return (
    <div className="flex flex-col items-start gap-1">
      <IssueButton onOpen={onOpen} reason={reason} describedBy={reason ? id : undefined} main />
      <DisabledReason id={id} reason={reason} />
    </div>
  )
}

/** Cmd+K opens the request without an answer, else the first part that can be issued. */
function useIssueInPalette(issue: CollectiveInvoiceIssue, openNext: (() => void) | null) {
  const { t } = useTranslation('sales')
  const access = useAccess()
  const run = issue.isUnclear ? issue.openUnclear : openNext
  const openIssue = useStableRun(() => run?.())
  const context = useMemo(() => ({ openIssue }), [openIssue])
  const issuable = run !== null && issue.opened === null
  const record = useMemo(() => ({ issuable }), [issuable])
  const definitions = useMemo(() => [invoiceCollectiveIssueAction(t, issue.isUnclear)], [t, issue.isUnclear])
  usePublishPageActions(definitions, record, context, access)
}

function useNotices(preview: CollectiveInvoicePreview, issue: CollectiveInvoiceIssue): DocumentNotice[] {
  const { t } = useTranslation('sales')
  const notices: DocumentNotice[] = []
  if (issue.isUnclear) {
    notices.push({
      id: 'unclear',
      content: t('invoices.collective.unclear'),
      action: <IssueButton onOpen={issue.openUnclear} reason={null} label={t('invoices.collective.resend')} />,
    })
  }
  if (preview.vat_may_belong_to_old_month) notices.push({ id: 'old-month', tone: 'warning', content: <OldMonthNotice /> })
  return notices
}

function useFacts({ recipient, site, month }: CollectiveInvoicePreview): PageFact[] {
  const { t } = useTranslation('sales')
  const access = useAccess()
  return [
    {
      id: 'recipient',
      label: t('invoices.collective.recipient'),
      value: recipient.name,
      important: true,
      to: can(access, 'customer.read') ? APP_ROUTE_PATHS.customerDetail.replace(':id', recipient.id) : null,
    },
    { id: 'site', label: t('invoices.collective.site'), value: site.name },
    { id: 'month', label: t('invoices.collective.month'), value: formatIsoMonth(month), important: true },
  ]
}

/** Every part with its reason and its way into the dialog. */
function useIssuableParts(parts: readonly Part[], issue: CollectiveInvoiceIssue) {
  const { t } = useTranslation('sales')
  const { isOwner } = useCustomerBlockOverrideDraft()
  const canOverrideNumber = canOverridePayerReferences(useAuthSession().data?.activeRole)
  return parts.map((part) => {
    const reason = issueReasonOf(part, { isOwner, canOverrideNumber, isUnclear: issue.isUnclear })
    return { part, reason: reason && t(`invoices.collective.reasons.${reason}`), onOpen: () => issue.open(part, parts.length - 1) }
  })
}

type IssuablePart = ReturnType<typeof useIssuableParts>[number]

function NothingOpen({ back }: { back: { to: string; label: string } }) {
  const { t } = useTranslation('sales')
  return (
    <Empty>
      <EmptyDescription>{t('invoices.collective.empty')}</EmptyDescription>
      <Button variant="outline" className="min-h-11" asChild><Link to={back.to}>{back.label}</Link></Button>
    </Empty>
  )
}

/** Several invoices have a button each; a single one is issued by the main action of the page. */
function Parts({ parts, back }: { parts: readonly IssuablePart[]; back: { to: string; label: string } }) {
  if (parts.length === 0) return <NothingOpen back={back} />
  if (parts.length === 1) return <CollectiveInvoicePart part={parts[0].part} />
  return parts.map(({ part, reason, onOpen }, index) => (
    <CollectiveInvoicePart
      key={part.fingerprint}
      part={part}
      place={{ index: index + 1, count: parts.length }}
      action={<PartAction onOpen={onOpen} reason={reason} />}
    />
  ))
}

/** Amounts and main action of the bar; none while there are several invoices or nothing is open. */
function useBar(parts: readonly IssuablePart[]) {
  const { t } = useTranslation('sales')
  const amountsOf = usePartAmounts()
  const [only, second] = parts
  if (!only || second) return {}
  return {
    totals: { label: t('orders.totals.label'), ...amountsOf(only.part) },
    mainAction: {
      button: (reasonId: string | undefined) => <IssueButton onOpen={only.onOpen} reason={only.reason} describedBy={reasonId} main />,
      reason: only.reason,
    },
  }
}

function PreviewView({ selection, preview, back }: { selection: CollectiveInvoiceSelection; preview: CollectiveInvoicePreview; back: { to: string; label: string } }) {
  const { t } = useTranslation('sales')
  const issue = useCollectiveInvoiceIssue(selection)
  const parts = useIssuableParts(preview.parts, issue)
  const facts = useFacts(preview)
  const notices = useNotices(preview, issue)
  const bar = useBar(parts)
  useIssueInPalette(issue, parts.find(({ reason }) => reason === null)?.onOpen ?? null)
  return (
    <>
      <RecordPage
        back={back}
        title={t('invoices.collective.title')}
        badges={preview.month_finished ? null : <Badge variant="outline">{t('invoices.collective.monthRunning')}</Badge>}
        facts={facts}
        notices={notices}
        {...bar}
      >
        <Parts parts={parts} back={back} />
      </RecordPage>
      <CollectiveInvoiceConfirmDialog issue={issue} />
    </>
  )
}

/** Preview and issue of the collective invoice of one customer, site and month (AUT-4537). */
export default function CollectiveInvoicePage() {
  const { t } = useTranslation('sales')
  const selection = useSelection()
  const query = useCollectiveInvoicePreview(selection)
  const back = useBack()
  usePageBreadcrumbs({ listPath: APP_ROUTE_PATHS.salesInvoices, currentLabel: t('invoices.collective.title') })

  return (
    <RecordState
      // A link without customer, site or month asks nothing: it is not found instead of loading forever.
      query={selection ? query : { ...query, isPending: false }}
      back={back}
      notFound={t('invoices.collective.notFound')}
      failedTitle={t('invoices.collective.loadFailed')}
    >
      {(preview) => (selection ? <PreviewView key={Object.values(selection).join()} selection={selection} preview={preview} back={back} /> : null)}
    </RecordState>
  )
}
