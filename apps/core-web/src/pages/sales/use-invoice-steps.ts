import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, type NavigateFunction } from 'react-router-dom'
import { toast } from 'sonner'
import { useSetActiveSite } from '@/api/sites'
import type { Invoice } from '@/api/types'
import type { InvoiceCreditContextResponseDto } from '@/api/useCreditNotes'
import { useAuditHistoryStep } from '@/components/audit/use-audit-history-step'
import type { InvoicePayments } from '@/components/finance/use-invoice-payments'
import { useRecordActions, type PageAction, type PageStep } from '@/components/page/page-actions'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { invoiceDetailActions, invoiceOpenWorkshopOrderAction } from '@/features/actions/invoice-actions'
import type { UsePdfDownloadResult } from '@/hooks/usePdfDownload'
import { formatInvoiceNumber } from '@/lib/format/display'
import { getInvoiceOverdueDays } from '@/lib/invoice-overdue'
import { shellSwitchSiteFailedMessage } from '@/lib/shell-session-toasts'
import { invoiceMainStep, type InvoiceMainStep } from './invoice-main-step'
import type { useInvoiceHandover } from './use-invoice-handover'
import type { useInvoiceSend } from './use-invoice-send'
import type { InvoiceSiteState } from './use-invoice-site'
import { asksForPayment } from './use-invoice-facts'

type DetailActions = ReturnType<typeof invoiceDetailActions>
type StepRecord = Parameters<DetailActions['preview']['isEnabled']>[0]
type StepContext = Parameters<DetailActions['preview']['run']>[1] & { navigate: NavigateFunction }

interface Sources {
  site: InvoiceSiteState
  coverageStatus: InvoiceCreditContextResponseDto['coverageStatus'] | undefined
  payments: InvoicePayments
  send: ReturnType<typeof useInvoiceSend>
  handover: ReturnType<typeof useInvoiceHandover>
  pdf: UsePdfDownloadResult
  onCreateCreditNote: () => void
  onRequestCreditNote: () => void
  onOpenPreview: () => void
}

/** Switching to the invoice's site, for a member who may activate it. */
function useSiteSwitch(site: InvoiceSiteState) {
  const { mutateAsync, isPending } = useSetActiveSite()
  const switchSite = useCallback(
    (siteId: string) => {
      mutateAsync(siteId).catch((error: unknown) => toast.error(shellSwitchSiteFailedMessage(error)))
    },
    [mutateAsync],
  )
  return { switchSite, isSwitching: isPending, switchableSiteId: site.isOtherSite && site.canSwitch ? site.siteId : null }
}

/** The steps of the invoice itself, each in the place it has while another step comes next. */
function useOwnSteps(invoice: Invoice, { site, coverageStatus, send, pdf, ...handlers }: Sources) {
  const { t } = useTranslation('sales')
  const navigate = useNavigate()
  const { switchSite, isSwitching, switchableSiteId } = useSiteSwitch(site)
  const { onCreateCreditNote, onRequestCreditNote, onOpenPreview } = handlers
  const { action: sendAction, open: onSend } = send
  const { download, isLoading: isDownloading } = pdf
  const record = useMemo(() => ({ ...invoice, coverageStatus, switchableSiteId }), [invoice, coverageStatus, switchableSiteId])
  const context = useMemo<StepContext>(
    () => ({ navigate, onCreateCreditNote, onRequestCreditNote, onDownloadPdf: () => download(), onOpenPreview, onSend, switchSite }),
    [navigate, onCreateCreditNote, onRequestCreditNote, download, onOpenPreview, onSend, switchSite],
  )
  const steps = useMemo<PageStep<StepRecord, StepContext>[]>(() => {
    const actions = invoiceDetailActions(t, site.siteName)
    const downloadPdf = isDownloading ? { ...actions.downloadPdf, label: t('invoices.detail.generatingPdf') } : actions.downloadPdf
    return [
      { place: 'more', action: invoiceOpenWorkshopOrderAction(t) },
      { place: 'more', action: actions.switchSite, loading: isSwitching },
      { place: 'documents', action: actions.preview },
      { place: 'documents', action: downloadPdf as DetailActions['preview'], loading: isDownloading },
      { place: 'documents', action: sendAction },
      { place: 'new', action: actions.createCreditNote },
      { place: 'new', action: actions.requestCreditNote },
    ]
  }, [t, site.siteName, isSwitching, isDownloading, sendAction])
  return useRecordActions('invoice', { record, context, steps, name: formatInvoiceNumber(invoice) })
}

const STEP_IDS: Record<Exclude<InvoiceMainStep, 'handover'>, string> = {
  issueInOrder: ENTITY_ACTION_IDS.invoiceOpenWorkshopOrder,
  switchSite: ENTITY_ACTION_IDS.invoiceSwitchSite,
  register: ENTITY_ACTION_IDS.invoiceTakeRegisterPayment,
  send: ENTITY_ACTION_IDS.invoiceSend,
  transfer: ENTITY_ACTION_IDS.invoiceRecordTransfer,
}

function mainStepId(invoice: Invoice, actions: readonly PageAction[], { payments, send, handover }: Sources) {
  const has = (step: keyof typeof STEP_IDS) => actions.some(({ id }) => id === STEP_IDS[step])
  const step = invoiceMainStep({
    offered: {
      issueInOrder: has('issueInOrder'),
      switchSite: has('switchSite'),
      register: has('register'),
      send: has('send'),
      // A written-off invoice only waits for money that may never come: no main button for it (AUT-4237).
      transfer: has('transfer') && invoice.payment_state !== 'WRITTEN_OFF',
      handover: handover.offered,
    },
    dueNow: asksForPayment(invoice),
    // A paid invoice needs no letter first, and an e-invoice goes out from its own card.
    neverSent: send.neverSent && invoice.status !== 'PAID' && !invoice.has_e_invoice,
    overdue: getInvoiceOverdueDays(invoice) > 0,
    loading: payments.isLoading || send.isLoading,
  })
  return step === 'handover' ? handover.actions[0]?.id : step && STEP_IDS[step]
}

/** Every step of the page with its place, and the id of the one that comes next. The other payment steps stand in the payment card. */
export function useInvoiceSteps(invoice: Invoice, sources: Sources) {
  const own = useOwnSteps(invoice, sources)
  const history = useAuditHistoryStep('invoice', invoice.id)
  const { payments, handover } = sources
  const mainId = mainStepId(invoice, [...own, ...payments.actions], sources) ?? undefined
  const main = [...own, ...payments.actions, ...handover.actions].filter(({ id }) => id === mainId).map((action) => ({ ...action, place: 'main' as const }))
  const others = [...own, ...history].filter(({ id }) => id !== mainId)
  return { actions: [...main, ...others], mainId }
}
