import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Download, Plus } from 'lucide-react'
import { fetchInvoicePdfGenerationError } from '@/api/invoices'
import { usePdfDownload, type UsePdfDownloadConfig } from '@/hooks/usePdfDownload'
import type { Invoice } from '@/api/types'
import type { InvoiceCreditContextResponseDto } from '@/api/useCreditNotes'
import { can } from '@/access/access'
import { canOpenBackOfficeDetail } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

const CREDIT_ELIGIBLE_STATUSES = new Set(['FINALIZED', 'ISSUED', 'PAID'])

export function isInvoiceCreditEligible(invoice: Invoice) {
  return CREDIT_ELIGIBLE_STATUSES.has(invoice.status)
}

export function canCreateInvoiceCreditNote(invoice: InvoiceDetailActionRecord) {
  return isInvoiceCreditEligible(invoice) && invoice.coverageStatus !== 'FULLY_CREDITED'
}

type InvoiceDetailActionRecord = Invoice & {
  coverageStatus?: InvoiceCreditContextResponseDto['coverageStatus']
}

type InvoiceDetailRunContext = {
  onDownloadPdf: (invoice: Invoice) => Promise<unknown>
  onCreateCreditNote: () => void
}

export function invoicePdfConfig(invoice: Invoice | undefined, t: TFunction<'sales'>): UsePdfDownloadConfig {
  const url = `/api/invoices/${invoice?.id}/pdf`
  return {
    postUrl: url,
    getUrl: url,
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
    () => ({ onDownloadPdf: (invoice: Invoice) => download(invoicePdfConfig(invoice, t)) }),
    [download, t],
  )
  return { runContext, isLoading }
}

export function createInvoiceDownloadAction<TRunContext extends Pick<InvoiceDetailRunContext, 'onDownloadPdf'>>(
  t: TFunction<'sales'>,
): EntityActionDefinition<Invoice, TRunContext> {
  return {
    id: ENTITY_ACTION_IDS.invoiceDownloadPdf,
    kind: 'run',
    label: t('invoices.detail.downloadPdf'),
    icon: Download,
    isAllowed: canOpenBackOfficeDetail,
    shortcutKey: 'p',
    isEnabled: (invoice) => invoice.status !== 'DRAFT' || !invoice.sales_order_id,
    run: async (invoice, { onDownloadPdf }) => { await onDownloadPdf(invoice) },
  }
}

export function invoiceDetailActions(t: TFunction<'sales'>) {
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
  return { downloadPdf, createCreditNote }
}

/** Invoice list: opens the order picker that creates the draft. */
export function createInvoiceListActions(t: TFunction<'sales'>) {
  const createFromOrder: EntityActionDefinition<Record<string, never>, { onOpenPicker: () => void }> = {
    id: ENTITY_ACTION_IDS.invoiceCreateFromOrder,
    kind: 'dialog',
    label: t('invoices.picker.title'),
    icon: Plus,
    isAllowed: canOpenBackOfficeDetail,
    isEnabled: () => true,
    run: (_record, { onOpenPicker }) => onOpenPicker(),
  }
  return { createFromOrder }
}

export function invoiceFinalizeAction(t: TFunction<'sales'>): EntityActionDefinition<
  Pick<Invoice, 'id' | 'status'>,
  { openFinalize: () => void }
> {
  return {
    id: ENTITY_ACTION_IDS.invoiceFinalize,
    kind: 'dialog',
    label: t('invoices.draft.finalize'),
    isAllowed: canOpenBackOfficeDetail,
    isEnabled: (invoice) => invoice.status === 'DRAFT',
    run: (_invoice, { openFinalize }) => openFinalize(),
  }
}
