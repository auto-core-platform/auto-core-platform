import type { Access } from '@/access/access'
import * as React from 'react'
import { Link, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useInvoice } from '@/api/sales'
import type { Invoice } from '@/api/types'
import { useCreditNote, type CreditNoteResponseDto } from '@/api/useCreditNotes'
import { usePdfDownload } from '@/hooks/usePdfDownload'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { usePageBreadcrumbs } from '@/hooks/usePageBreadcrumbs'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { DocumentSaveIndicator } from '@/components/document-save/DocumentSaveIndicator'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import {
  createCreditNotePrintAction,
  createCreditNoteDraftActions,
  creditNoteToActionRecord,
  type CreditNoteRowActionContext,
} from '@/features/actions/credit-note-row-actions'
import { canManageCreditNotes } from '@/lib/credit-note-quantity'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { getErrorMessage } from '@/lib/error-utils'
import { DetailSkeleton } from '@/components/ui/skeleton-presets'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { PageHeader } from '@/components/layout/PageHeader'
import { CustomerCreditNotice } from '@/components/finance/CustomerCreditNotice'
import { EInvoiceDocumentCard } from '@/components/e-invoice/EInvoiceDocumentCard'
import {
  CreditedLinesCard,
  CreditNoteDialogs,
  CreditNoteInfoCard,
  CreditNoteTitle,
  useCreditNoteTitleText,
  CreditNoteTotalsCard,
} from './credit-note-detail-sections'
import { useCreditNoteAccess, useCreditNoteActions } from './useCreditNoteActions'
import { useCreditNoteDraft } from './useCreditNoteDraft'
import { CreditNoteReversalCard } from './CreditNoteReversalCard'
import { CreditNoteStockReturnHint } from './CreditNoteStockReturnHint'
import { CreditNoteVehicleReturnHint } from './CreditNoteVehicleReturnHint'
import { getStockReturnLines } from '@/lib/credit-note-stock-return'
import { canManageInventoryItems } from '@/features/inventory/inventory-management-permissions'

/**
 * Print action for a finalized credit note, rendered through the shared registry
 * button so it stays reachable via Cmd+K with identical access gating. OWNER/ADMIN
 * generate on demand (POST then GET); read-only roles (SALES) may only fetch an
 * already-generated PDF over GET and see a short hint when none exists yet.
 */
function CreditNotePrintButton({
  creditNote,
  access,
}: {
  creditNote: CreditNoteResponseDto
  access: Access
}) {
  const { t } = useTranslation('finance')
  const pdfDownload = usePdfDownload()
  const action = React.useMemo(() => createCreditNotePrintAction(t), [t])
  const record = React.useMemo(
    () => creditNoteToActionRecord(creditNote, access),
    [creditNote, access],
  )
  const runContext = React.useMemo<CreditNoteRowActionContext>(
    () => ({ t, generateAndDownload: pdfDownload.download }),
    [t, pdfDownload.download],
  )

  const pdfFailed = !creditNote.pdfGeneratedAt && !!creditNote.pdfGenerationError
  if (!canManageCreditNotes(access) && !creditNote.pdfGeneratedAt) {
    return (
      <p
        className={pdfFailed ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}
        role={pdfFailed ? 'alert' : undefined}
      >
        {t(
          pdfFailed
            ? 'creditNotes.detail.pdfFailedReadOnlyHint'
            : 'creditNotes.detail.pdfNotGeneratedHint',
        )}
      </p>
    )
  }

  return (
    <div className="flex flex-col items-end gap-1">
      {pdfFailed ? (
        <p className="text-xs text-destructive" role="alert">
          {t('creditNotes.detail.pdfFailedHint')}
        </p>
      ) : null}
      <RegistryActionButton
        action={action}
        record={record}
        runContext={runContext}
        access={access}
        variant="default"
        className="min-h-11"
        loading={pdfDownload.isLoading}
        label={pdfDownload.isLoading ? t('shared.generating') : undefined}
      />
    </div>
  )
}

type HeaderActionsProps = {
  creditNote: CreditNoteResponseDto
  canEditDraft: boolean
  access: Access
  saveStatus: React.ComponentProps<typeof DocumentSaveIndicator>['status']
  finalizeDisabled: boolean
  onVoid: () => Promise<void>
  setFinalizeOpen: (open: boolean) => void
}

/** Top-right header actions: autosave status and void/finalize for a draft, print for a finalized note. */
function CreditNoteHeaderActions({
  creditNote,
  canEditDraft,
  access,
  saveStatus,
  finalizeDisabled,
  onVoid,
  setFinalizeOpen,
}: HeaderActionsProps) {
  const { t } = useTranslation('finance')

  const { finalize, voidDraft } = createCreditNoteDraftActions(t)
  const runContext = { openFinalize: () => setFinalizeOpen(true), onVoid }
  usePublishCurrentRecordActions(
    'credit_note', creditNote, finalizeDisabled ? [voidDraft] : [voidDraft, finalize],
    runContext, access, creditNote.creditNumber ?? creditNote.id,
  )

  return (
    <>
      {canEditDraft ? <DocumentSaveIndicator status={saveStatus} /> : null}
      {canEditDraft ? (
        <>
          <RegistryActionButton
            action={voidDraft}
            record={creditNote}
            access={access}
            runContext={runContext}
            variant="outline"
            className="max-sm:min-h-11"
          />
          <RegistryActionButton
            action={finalize}
            record={creditNote}
            access={access}
            runContext={runContext}
            variant="default"
            className="max-sm:min-h-11"
            disabled={finalizeDisabled}
          />
        </>
      ) : null}
      {creditNote.status === 'FINALIZED' || creditNote.status === 'REVERSED' ? <CreditNotePrintButton creditNote={creditNote} access={access} /> : null}
    </>
  )
}

/** Only a structured credit note has an archived e-invoice. */
function CreditNoteEInvoice({ creditNote }: { creditNote: CreditNoteResponseDto }) {
  if (!creditNote.hasEInvoice) return null
  return <EInvoiceDocumentCard parent="credit-notes" id={creditNote.id} number={creditNote.creditNumber ?? creditNote.id} />
}

/** Document title and breadcrumb (credit notes list > this note). */
function useCreditNoteHeadTitles(creditNote: CreditNoteResponseDto | undefined, originalInvoice: Invoice | undefined) {
  const { t } = useTranslation('finance')
  const titleText = useCreditNoteTitleText(creditNote, originalInvoice)
  useDocumentTitle(titleText)
  usePageBreadcrumbs({
    listPath: APP_ROUTE_PATHS.creditNotes,
    currentLabel: titleText ?? t('creditNotes.detail.loading'),
  })
}

/** The way back to the origin invoice, so no credit note page is a dead end. */
function BackToInvoiceLink({
  creditNote,
  originalInvoice,
}: {
  creditNote: CreditNoteResponseDto
  originalInvoice: Invoice | undefined
}) {
  const { t } = useTranslation('finance')
  const invoiceNumber = originalInvoice?.invoice_number ?? creditNote.originalInvoiceNumber
  return (
    <Link
      to={APP_ROUTE_PATHS.salesInvoiceDetail.replace(':id', creditNote.originalInvoiceId)}
      className="inline-flex min-h-11 items-center text-sm text-primary underline-offset-4 hover:underline"
      data-testid="credit-note-back-to-invoice"
    >
      {t('creditNotes.detail.backToInvoice', { invoice: invoiceNumber ?? t('creditNotes.detail.originalInvoice') })}
    </Link>
  )
}

export default function CreditNoteDetailPage() {
  const { t } = useTranslation('finance')
  React.useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])

  const { id = '' } = useParams<{ id: string }>()
  const { data: creditNote, isLoading, isError, error } = useCreditNote(id)
  const { data: originalInvoice } = useInvoice(creditNote?.originalInvoiceId ?? '')
  useCreditNoteHeadTitles(creditNote, originalInvoice)
  const { access, canEditDraft } = useCreditNoteAccess(creditNote)
  const draft = useCreditNoteDraft({
    id,
    creditNote,
    canEditDraft,
    minDate: originalInvoice?.date?.slice(0, 10),
  })
  const actions = useCreditNoteActions(creditNote, draft)

  const stockReturnLines = React.useMemo(
    () =>
      creditNote?.status === 'FINALIZED'
        ? getStockReturnLines(creditNote, originalInvoice)
        : [],
    [creditNote, originalInvoice],
  )

  if (isLoading) {
    return <DetailSkeleton label={t('creditNotes.detail.loading')} />
  }

  if (isError || !creditNote) {
    return (
      <Empty>
        <EmptyDescription>{getErrorMessage(error, t('creditNotes.detail.notFound'))}</EmptyDescription>
      </Empty>
    )
  }

  return (
    <div className="space-y-6">
      <BackToInvoiceLink creditNote={creditNote} originalInvoice={originalInvoice} />
      <PageHeader
        className="mb-0"
        title={<CreditNoteTitle creditNote={creditNote} originalInvoice={originalInvoice} />}
        actions={
          <CreditNoteHeaderActions
            creditNote={creditNote}
            canEditDraft={canEditDraft}
            access={access}
            saveStatus={draft.saveStatus}
            finalizeDisabled={actions.finalizeDisabled}
            onVoid={actions.handleVoid}
            setFinalizeOpen={actions.setFinalizeOpen}
          />
        }
      />

      <CustomerCreditNotice amount={originalInvoice?.customer_credit_amount} className='mt-6' />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        <div className="space-y-6 lg:col-span-1">
          <CreditNoteInfoCard
            creditNote={creditNote}
            originalInvoice={originalInvoice}
            draft={draft}
            canEditDraft={canEditDraft}
          />
          <CreditNoteTotalsCard creditNote={creditNote} />
        </div>

        <div className="lg:col-span-2 space-y-6">
          <CreditNoteEInvoice creditNote={creditNote} />
          <CreditNoteVehicleReturnHint
            creditNote={creditNote}
            vehicleSaleId={originalInvoice?.vehicle_sale_id}
            access={access}
          />
          <CreditNoteStockReturnHint creditNoteId={creditNote.id} lines={stockReturnLines} canBook={canManageInventoryItems(access)} />
          <CreditNoteReversalCard
            creditNote={creditNote}
            hasStockLines={stockReturnLines.length > 0}
            access={access}
          />
          <CreditedLinesCard
            creditNote={creditNote}
            originalInvoice={originalInvoice}
            draft={draft}
            canEditDraft={canEditDraft}
          />
        </div>
      </div>

      <CreditNoteDialogs
        finalizeOpen={canEditDraft && actions.finalizeOpen}
        setFinalizeOpen={actions.setFinalizeOpen}
        onFinalize={() => void actions.handleFinalize()}
      />
    </div>
  )
}
