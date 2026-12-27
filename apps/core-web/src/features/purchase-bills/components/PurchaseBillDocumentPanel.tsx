import { useEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Download, ExternalLink } from 'lucide-react'
import { toast } from 'sonner'
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'
import { useUploadPurchaseInvoiceDocument, usePurchaseInvoiceDocumentBlob } from '@/api/purchase-invoice-document'
import type { PurchaseInvoice } from '@/api/types'
import { useAccess } from '@/access/use-access'
import { can } from '@/access/access'
import { formatDateTime } from '@/lib/format'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { createPurchaseInvoiceDocumentActions } from '@/features/actions/purchase-invoice-document-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { useStableRun } from '@/features/actions/use-stable-run'
import { useBillDocumentDraft } from '../hooks/useBillDocumentDraft'
import { BillDocumentPicker } from './BillDocumentPicker'
import { PurchaseBillLateDocumentNote } from './PurchaseBillLateDocument'
import { BillDocumentLeaveGuard } from './PurchaseBillLeaveGuard'

type Props = {
    invoice: Pick<PurchaseInvoice, 'id' | 'document' | 'status' | 'vendor_invoice_number'>
    /** Set while the bill is a draft: the file can be attached or replaced. */
    draft?: DocumentDraft
}

/** The waiting pages; on a draft the form holds them, so it can stop posting while they are not uploaded. */
type DocumentDraft = {
    pages: File[]
    onPagesChange: (pages: File[]) => void
    busy: boolean
    onBusyChange: (busy: boolean) => void
}

function useObjectUrl(blob: Blob | undefined): string | null {
    const [url, setUrl] = useState<string | null>(null)
    useEffect(() => {
        if (!blob) return
        const next = URL.createObjectURL(blob)
        setUrl(next)
        return () => {
            URL.revokeObjectURL(next)
            setUrl(null)
        }
    }, [blob])
    return url
}

function DocumentPreview({ url, filename, contentType }: { url: string; filename: string; contentType: string }) {
    const { t } = useTranslation('finance')
    return contentType === 'application/pdf' ? (
        <iframe src={url} title={t('purchaseBills.document.previewTitle')} className="h-[32rem] w-full rounded-md border bg-muted/30" />
    ) : (
        <img
            src={url}
            alt={t('purchaseBills.document.previewAlt', { name: filename })}
            className="max-h-[32rem] w-full rounded-md border bg-muted/30 object-contain"
        />
    )
}

function DocumentDropzone({
    hasDocument,
    invoiceId,
    draft,
    inputRef,
}: {
    hasDocument: boolean
    invoiceId: string
    draft: DocumentDraft
    inputRef: RefObject<HTMLInputElement | null>
}) {
    const { pages, onPagesChange: setPages } = draft
    const { t } = useTranslation('finance')
    const access = useAccess()
    const upload = useUploadPurchaseInvoiceDocument(invoiceId)
    const [failure, setFailure] = useState<string | null>(null)
    const { uploadPages } = useMemo(() => createPurchaseInvoiceDocumentActions(t), [t])

    const send = (files: File[]) => {
        setFailure(null)
        upload.mutate(files, {
            onSuccess: () => {
                setPages([])
                toast.success(t('purchaseBills.document.toast.uploaded'))
            },
            onError: (error) => {
                const generic = t('purchaseBills.document.toast.uploadFailed')
                const text = getErrorCode(error)?.startsWith('PURCHASE_DOCUMENT_') ? getErrorMessage(error, generic) : generic
                setFailure(text)
                toast.error(text)
            },
        })
    }
    const record = useMemo(
        () => ({ id: invoiceId, pageCount: draft.busy ? 0 : pages.length }),
        [invoiceId, pages.length, draft.busy],
    )
    const actions = useMemo(() => [uploadPages], [uploadPages])
    const run = useStableRun(() => send(pages))
    const runContext = useMemo(() => ({ run }), [run])
    usePublishCurrentRecordActions('purchase_bill', record, actions, runContext, access, t('purchaseBills.document.title'))

    return (
        <BillDocumentPicker
            pages={pages}
            onPagesChange={(next) => {
                setFailure(null)
                setPages(next)
            }}
            hasDocument={hasDocument}
            busy={upload.isPending}
            onSingleFile={(file) => send([file])}
            onBusyChange={draft.onBusyChange}
            inputRef={inputRef}
            error={failure}
        >
            <RegistryActionButton
                action={uploadPages}
                record={record}
                runContext={runContext}
                access={access}
                variant="default"
                className="min-h-11"
                whenUnavailable="disable"
            />
        </BillDocumentPicker>
    )
}

/** A posted bill has no form that would hold the waiting pages, so the card does. */
function LateDropzone({ invoiceId, inputRef }: { invoiceId: string; inputRef: RefObject<HTMLInputElement | null> }) {
    const { documentFiles, setDocumentFiles, documentBusy, setDocumentBusy } = useBillDocumentDraft()
    const draft = { pages: documentFiles, onPagesChange: setDocumentFiles, busy: documentBusy, onBusyChange: setDocumentBusy }
    return (
        <>
            <BillDocumentLeaveGuard waiting={documentFiles.length > 0 || documentBusy} />
            <DocumentDropzone hasDocument={false} invoiceId={invoiceId} draft={draft} inputRef={inputRef} />
        </>
    )
}

/** A posted or paid bill without a document takes one once (AUT-3266). */
function useLateUpload(invoice: Props['invoice']): boolean {
    const access = useAccess()
    const posted = invoice.status === 'POSTED' || invoice.status === 'PAID'
    return posted && !invoice.document && can(access, 'purchase.invoice.update')
}

/** Who handed the document in after posting, and when. */
function LateDocumentLine({ document }: { document: PurchaseInvoice['document'] }) {
    const { t } = useTranslation('finance')
    if (!document?.addedAfterPosting) return null
    const at = formatDateTime(document.uploadedAt)
    return (
        <p className="text-sm text-muted-foreground" data-testid="purchase-bill-document-late">
            {document.addedBy
                ? t('purchaseBills.document.addedLateBy', { at, name: document.addedBy })
                : t('purchaseBills.document.addedLate', { at })}
        </p>
    )
}

/** Original supplier document: attach and preview on a draft, open or download once posted. */
export function PurchaseBillDocumentPanel({ invoice, draft }: Props) {
    const { t } = useTranslation('finance')
    const document = invoice.document ?? null
    const blob = usePurchaseInvoiceDocumentBlob(invoice.id, document?.uploadedAt)
    const url = useObjectUrl(blob.data)
    const late = useLateUpload(invoice)
    const inputRef = useRef<HTMLInputElement>(null)

    return (
        <section className="bg-card rounded-lg border p-4 space-y-4" aria-label={t('purchaseBills.document.title')}>
            <div className="flex items-center gap-1">
                <h2 className="text-lg font-semibold">{t('purchaseBills.document.title')}</h2>
                <InfoHint label={t('purchaseBills.document.hintLabel')}>{t('purchaseBills.document.retention')}</InfoHint>
            </div>

            {draft && <DocumentDropzone hasDocument={Boolean(document)} invoiceId={invoice.id} draft={draft} inputRef={inputRef} />}
            {late && <LateDropzone invoiceId={invoice.id} inputRef={inputRef} />}
            {late && <PurchaseBillLateDocumentNote invoice={invoice} inputRef={inputRef} />}

            {!document && !draft && <p className="text-sm text-muted-foreground">{t('purchaseBills.document.empty')}</p>}
            <LateDocumentLine document={document} />
            {document && blob.isError && <p className="text-sm text-destructive">{t('purchaseBills.document.previewFailed')}</p>}
            {document && blob.isLoading && <p className="text-sm text-muted-foreground">{t('purchaseBills.document.previewLoading')}</p>}
            {document && url && (
                <>
                    <DocumentPreview url={url} filename={document.filename} contentType={document.contentType} />
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground" title={document.filename}>
                            {document.filename}
                        </span>
                        <Button variant="outline" className="min-h-11" asChild>
                            <a href={url} target="_blank" rel="noopener noreferrer">
                                <ExternalLink className="mr-2 h-4 w-4" />
                                {t('purchaseBills.document.open')}
                            </a>
                        </Button>
                        <Button variant="outline" className="min-h-11" asChild>
                            <a href={url} download={document.filename}>
                                <Download className="mr-2 h-4 w-4" />
                                {t('purchaseBills.document.download')}
                            </a>
                        </Button>
                    </div>
                </>
            )}
        </section>
    )
}
