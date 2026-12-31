import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { ArrowRight, ArrowRightLeft, Download, Eye, FileCheck, Plus, Printer, Send, Trash2 } from 'lucide-react'
import type { NavigateFunction } from 'react-router-dom'
import { fetchInvoicePdfGenerationError } from '@/api/invoices'
import { usePdfDownload, type UsePdfDownloadConfig } from '@/hooks/usePdfDownload'
import type { Invoice, InvoiceListEntry } from '@/api/types'
import type { InvoiceCreditContextResponseDto } from '@/api/useCreditNotes'
import { can, type Access } from '@/access/access'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { canCreateInvoiceDraft, canIssueInvoice, canOpenBackOfficeDetail } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'
import { buildActionDialogHref } from './use-action-dialog-param'

const CREDIT_ELIGIBLE_STATUSES = new Set(['FINALIZED', 'ISSUED', 'PAID'])

export function isInvoiceCreditEligible(invoice: { status: string }) {
  return CREDIT_ELIGIBLE_STATUSES.has(invoice.status)
}

export function canRequestCreditNote(access: Access | null | undefined): boolean {
  return can(access, 'credit_note.request') && !can(access, 'credit_note.create')
}

/** AUT-4537: bills the counter deliveries of a month and has no single source order. */
export function isCollectiveInvoice(invoice: Pick<Invoice, 'origin'>) {
  return invoice.origin === 'COLLECTIVE_COUNTER'
}

export function canCreateInvoiceCreditNote(invoice: InvoiceDetailActionRecord) {
  return isInvoiceCreditEligible(invoice) && invoice.coverageStatus !== 'FULLY_CREDITED'
}

type InvoiceDetailActionRecord = Invoice & {
  coverageStatus?: InvoiceCreditContextResponseDto['coverageStatus']
  /** The invoice belongs to another, switchable site than the active one (AUT-2848). */
  switchableSiteId?: string | null
}

type InvoiceDetailRunContext = {
  onDownloadPdf: (invoice: InvoiceListEntry) => Promise<unknown>
  onCreateCreditNote: () => void
  onRequestCreditNote: () => void
  onOpenPreview: () => void
  onSend: () => void
  switchSite?: (siteId: string) => void
}

export function invoicePdfConfig(invoice: InvoiceListEntry | undefined, t: TFunction<'sales'>): UsePdfDownloadConfig {
  const url = `/api/invoices/${invoice?.id}/pdf`
  return {
    postUrl: url,
    getUrl: url,
    // AUT-3324: a download only reads; generation is requested when the PDF is missing.
    readFirst: true,
    filename: `invoice-${invoice?.invoice_number || invoice?.id}`.replace(/[^a-z0-9]/gi, '_').toLowerCase() + '.pdf',
    checkGenerationFailed: () => invoice ? fetchInvoicePdfGenerationError(invoice.id) : Promise.resolve(null),
    messages: {
      generating: t('invoices.detail.generatingPdf'),
      success: t('invoices.detail.pdfSuccess'),
      errorFallback: t('invoices.detail.pdfError'),
    },
  }
}

export function useInvoicePdfActionContext() {
  const { t } = useTranslation('sales')
  const { download, isLoading } = usePdfDownload()
  const runContext = useMemo(
    () => ({ onDownloadPdf: (invoice: InvoiceListEntry) => download(invoicePdfConfig(invoice, t)) }),
    [download, t],
  )
  return { runContext, isLoading }
}

export function createInvoiceDownloadAction<TRunContext extends Pick<InvoiceDetailRunContext, 'onDownloadPdf'>>(
  t: TFunction<'sales'>,
): EntityActionDefinition<InvoiceListEntry, TRunContext> {
  return {
    id: ENTITY_ACTION_IDS.invoiceDownloadPdf,
    kind: 'run',
    label: t('invoices.detail.downloadPdf'),
    icon: Download,
    isAllowed: canOpenBackOfficeDetail,
    shortcutKey: 'p',
    // A draft has no PDF yet (the server refuses it): its customer document is the preview.
    isEnabled: (invoice) => invoice.status !== 'DRAFT',
    run: async (invoice, { onDownloadPdf }) => { await onDownloadPdf(invoice) },
  }
}

const SENDABLE_STATUSES = new Set(['FINALIZED', 'ISSUED', 'PAID'])

/** AUT-4065: the issued invoice goes to the print dialog from the workshop order. */
export function invoicePrintAction(
  t: TFunction<'sales'>,
): EntityActionDefinition<Pick<Invoice, 'status'>, { onPrint: () => void }> {
  return {
    id: ENTITY_ACTION_IDS.invoicePrint,
    kind: 'run',
    label: t('invoices.detail.print'),
    icon: Printer,
    isAllowed: canOpenBackOfficeDetail,
    isEnabled: (invoice) => SENDABLE_STATUSES.has(invoice.status),
    run: (_invoice, { onPrint }) => onPrint(),
  }
}

/** AUT-3332: mirrors `POST /invoices/:id/deliveries`; `sentBefore` names the button "send again". */
export function invoiceSendAction(
  t: TFunction<'sales'>,
  sentBefore: boolean,
): EntityActionDefinition<Pick<Invoice, 'status'>, { onSend: () => void }> {
  return {
    id: ENTITY_ACTION_IDS.invoiceSend,
    kind: 'dialog',
    label: sentBefore ? t('invoices.delivery.resend') : t('invoices.delivery.send'),
    icon: Send,
    isAllowed: (access) => can(access, 'invoice.send'),
    isEnabled: (invoice) => SENDABLE_STATUSES.has(invoice.status),
    run: (_invoice, { onSend }) => onSend(),
  }
}

export type InvoiceDraftDiscardRecord = Pick<Invoice, 'id' | 'status' | 'sales_order_id'>

/** AUT-3316: removes a sales order draft; the order is free again. Issued invoices are never offered. */
export function invoiceDiscardDraftAction(
  t: TFunction<'sales'>,
): EntityActionDefinition<InvoiceDraftDiscardRecord, { onDiscardDraft: (invoice: InvoiceDraftDiscardRecord) => void | Promise<void> }> {
  return {
    id: ENTITY_ACTION_IDS.invoiceDiscardDraft,
    kind: 'run',
    label: t('invoices.draft.discard'),
    icon: Trash2,
    destructive: true,
    confirm: {
      title: t('invoices.draft.discardTitle'),
      description: t('invoices.draft.discardDescription'),
      confirmLabel: t('invoices.draft.discard'),
      cancelLabel: t('shared.cancel'),
    },
    // Mirrors backend `DELETE /invoices/:id`.
    isAllowed: (access) => canOpenBackOfficeDetail(access) && canCreateInvoiceDraft(access),
    isEnabled: (invoice) => invoice.status === 'DRAFT' && Boolean(invoice.sales_order_id),
    run: (invoice, { onDiscardDraft }) => onDiscardDraft(invoice),
  }
}

/** A draft created from a workshop order is issued in that order. */
export function isWorkshopDraft(invoice: Pick<Invoice, 'status' | 'workshop_order_id'>): boolean {
  return invoice.status === 'DRAFT' && Boolean(invoice.workshop_order_id)
}

export function invoiceOpenWorkshopOrderAction(
  t: TFunction<'sales'>,
): EntityActionDefinition<InvoiceListEntry, { navigate: NavigateFunction }> {
  return {
    id: ENTITY_ACTION_IDS.invoiceOpenWorkshopOrder,
    kind: 'navigate',
    label: t('invoices.detail.issueInOrder'),
    icon: ArrowRight,
    isAllowed: (access) => can(access, 'workshop.order.read'),
    isEnabled: isWorkshopDraft,
    run: (invoice, { navigate }) => {
      // The order page opens the billing panel and the issue confirmation; the draft page never issues itself.
      const path = APP_ROUTE_PATHS.workshopOrderDetail.replace(':id', invoice.workshop_order_id ?? '')
      navigate(buildActionDialogHref(path, ENTITY_ACTION_IDS.workOrderIssueInvoice))
    },
  }
}

/** The customer document of an invoice; the detail page and the draft page offer the same action. */
export function invoicePreviewAction(
  t: TFunction<'sales'>,
): EntityActionDefinition<Pick<Invoice, 'id'>, { onOpenPreview: () => void }> {
  return {
    id: ENTITY_ACTION_IDS.invoicePreview,
    kind: 'dialog',
    label: t('invoices.detail.preview'),
    icon: Eye,
    isAllowed: canOpenBackOfficeDetail,
    isEnabled: () => true,
    run: (_invoice, { onOpenPreview }) => onOpenPreview(),
  }
}

export function invoiceDetailActions(t: TFunction<'sales'>, siteName?: string | null) {
  const downloadPdf = createInvoiceDownloadAction<InvoiceDetailRunContext>(t)
  const createCreditNote: EntityActionDefinition<InvoiceDetailActionRecord, InvoiceDetailRunContext> = {
    id: ENTITY_ACTION_IDS.invoiceCreateCreditNote,
    kind: 'dialog',
    label: t('invoices.detail.creditNote'),
    icon: Plus,
    isAllowed: (access) => can(access, 'credit_note.create'),
    isEnabled: canCreateInvoiceCreditNote,
    run: (_invoice, { onCreateCreditNote }) => onCreateCreditNote(),
  }
  // AUT-2952: for those who may not create one themselves; accounting and admins create directly.
  const requestCreditNote: EntityActionDefinition<InvoiceDetailActionRecord, InvoiceDetailRunContext> = {
    id: ENTITY_ACTION_IDS.invoiceRequestCreditNote,
    kind: 'dialog',
    label: t('invoices.detail.requestCreditNote'),
    icon: Plus,
    isAllowed: canRequestCreditNote,
    isEnabled: canCreateInvoiceCreditNote,
    run: (_invoice, { onRequestCreditNote }) => onRequestCreditNote(),
  }
  const preview: EntityActionDefinition<InvoiceDetailActionRecord, InvoiceDetailRunContext> = invoicePreviewAction(t)
  // Payments are recorded at the invoice's site: the page offers the switch instead of a dead-end form.
  const switchSite: EntityActionDefinition<InvoiceDetailActionRecord, InvoiceDetailRunContext> = {
    id: ENTITY_ACTION_IDS.invoiceSwitchSite,
    kind: 'run',
    label: t('invoices.detail.switchSite', { site: siteName ?? '' }),
    icon: ArrowRightLeft,
    isAllowed: canOpenBackOfficeDetail,
    isEnabled: (invoice) => Boolean(invoice.switchableSiteId),
    run: (invoice, { switchSite: doSwitch }) => {
      if (invoice.switchableSiteId) doSwitch?.(invoice.switchableSiteId)
    },
  }
  return { downloadPdf, createCreditNote, requestCreditNote, preview, switchSite }
}

/** Invoice list: the order picker and the invoice without an order (AUT-3333). */
export function createInvoiceListActions(t: TFunction<'sales'>) {
  const createFromOrder: EntityActionDefinition<Record<string, never>, { onOpenPicker: () => void }> = {
    id: ENTITY_ACTION_IDS.invoiceCreateFromOrder,
    kind: 'dialog',
    label: t('invoices.picker.title'),
    icon: Plus,
    isAllowed: canCreateInvoiceDraft,
    isEnabled: () => true,
    run: (_record, { onOpenPicker }) => onOpenPicker(),
  }
  const createFree: EntityActionDefinition<Record<string, never>, { onOpenFree: () => void }> = {
    id: ENTITY_ACTION_IDS.invoiceCreateFree,
    kind: 'dialog',
    label: t('invoices.free.title'),
    icon: Plus,
    isAllowed: canCreateInvoiceDraft,
    isEnabled: () => true,
    run: (_record, { onOpenFree }) => onOpenFree(),
  }
  return { createFromOrder, createFree }
}

/**
 * AUT-4537: opens the confirmation of the collective invoice; `issuable` is false while the page says why not.
 * `resends`: a request without a clear answer is sent again.
 */
export function invoiceCollectiveIssueAction(
  t: TFunction<'sales'>,
  resends = false,
): EntityActionDefinition<{ issuable: boolean }, { openIssue: () => void }> {
  return {
    id: ENTITY_ACTION_IDS.invoiceCollectiveIssue,
    kind: 'dialog',
    label: resends ? t('invoices.collective.resend') : t('invoices.collective.issue'),
    icon: FileCheck,
    isAllowed: (access) => can(access, 'invoice.collective.issue'),
    isEnabled: ({ issuable }) => issuable,
    run: (_record, { openIssue }) => openIssue(),
  }
}

export function invoiceFinalizeAction(t: TFunction<'sales'>): EntityActionDefinition<
  Pick<Invoice, 'id' | 'status'>,
  { openFinalize: () => void }
> {
  return {
    id: ENTITY_ACTION_IDS.invoiceFinalize,
    kind: 'dialog',
    label: t('invoices.draft.finalize'),
    icon: FileCheck,
    isAllowed: (access) => canOpenBackOfficeDetail(access) && canIssueInvoice(access),
    isEnabled: (invoice) => invoice.status === 'DRAFT',
    run: (_invoice, { openFinalize }) => openFinalize(),
  }
}
