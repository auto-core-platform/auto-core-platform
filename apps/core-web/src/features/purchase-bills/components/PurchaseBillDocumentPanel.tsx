import { useEffect, useRef, useState } from 'react'
import type { DragEvent, RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Download, ExternalLink, FileUp, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'
import { useUploadPurchaseInvoiceDocument, usePurchaseInvoiceDocumentBlob } from '@/api/purchase-invoice-document'
import type { PurchaseInvoice } from '@/api/types'
import { useAccess } from '@/access/use-access'
import { can } from '@/access/access'
import { formatDateTime } from '@/lib/format'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { PURCHASE_DOCUMENT_ACCEPT, validatePurchaseDocumentFile } from '../document-file'
import { PurchaseBillLateDocumentNote } from './PurchaseBillLateDocument'

type Props = {
    invoice: Pick<PurchaseInvoice, 'id' | 'document' | 'status' | 'vendor_invoice_number'>
    /** True while the bill is a draft: the file can be attached or replaced. */
    editable: boolean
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
    inputRef,
}: {
    hasDocument: boolean
    invoiceId: string
    inputRef: RefObject<HTMLInputElement | null>
}) {
    const { t } = useTranslation('finance')
    const upload = useUploadPurchaseInvoiceDocument(invoiceId)
    const [dragging, setDragging] = useState(false)
    // The reason stays on the card; a toast alone disappears before it is read.
    const [reason, setReason] = useState<string | null>(null)

    const send = (file: File | undefined) => {
        if (!file) return
        const problem = validatePurchaseDocumentFile({ type: file.type, size: file.size, name: file.name })
        if (problem) {
            const text = problem === 'tooLarge' ? t('purchaseBills.document.toast.tooLarge') : t('purchaseBills.document.toast.invalidType')
            setReason(text)
            toast.error(text)
            return
        }
        setReason(null)
        upload.mutate(file, {
            onSuccess: () => toast.success(t('purchaseBills.document.toast.uploaded')),
            onError: (error) => {
                const generic = t('purchaseBills.document.toast.uploadFailed')
                const text = getErrorCode(error)?.startsWith('PURCHASE_DOCUMENT_') ? getErrorMessage(error, generic) : generic
                setReason(text)
                toast.error(text)
            },
        })
    }
    const onDrop = (event: DragEvent<HTMLDivElement>) => {
        event.preventDefault()
        setDragging(false)
        send(event.dataTransfer.files[0])
    }

    return (
        <div
            data-testid="purchase-bill-document-dropzone"
            onDragOver={(event) => {
                event.preventDefault()
                setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            className={`flex flex-col items-center gap-2 rounded-md border border-dashed p-4 text-center text-sm ${dragging ? 'border-primary bg-primary/5' : ''}`}
        >
            {!hasDocument && <p className="text-muted-foreground">{t('purchaseBills.document.dropTitle')}</p>}
            <Button variant="outline" className="min-h-11 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring" asChild>
                <label aria-disabled={upload.isPending} className={upload.isPending ? 'pointer-events-none opacity-50' : 'cursor-pointer'}>
                    {upload.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileUp className="mr-2 h-4 w-4" />}
                    {upload.isPending
                        ? t('purchaseBills.document.uploading')
                        : hasDocument
                          ? t('purchaseBills.document.replace')
                          : t('purchaseBills.document.choose')}
                    <input
                        ref={inputRef}
                        type="file"
                        accept={PURCHASE_DOCUMENT_ACCEPT}
                        className="sr-only"
                        disabled={upload.isPending}
                        data-testid="purchase-bill-document-input"
                        onChange={(event) => {
                            send(event.target.files?.[0])
                            event.target.value = ''
                        }}
                    />
                </label>
            </Button>
            {reason && (
                <p role="alert" className="text-sm text-destructive">
                    {reason}
                </p>
            )}
        </div>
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
export function PurchaseBillDocumentPanel({ invoice, editable }: Props) {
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

            {(editable || late) && <DocumentDropzone hasDocument={Boolean(document)} invoiceId={invoice.id} inputRef={inputRef} />}
            {late && <PurchaseBillLateDocumentNote invoice={invoice} inputRef={inputRef} />}

            {!document && !editable && <p className="text-sm text-muted-foreground">{t('purchaseBills.document.empty')}</p>}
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
