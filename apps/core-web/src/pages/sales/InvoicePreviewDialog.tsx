import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { fetchInvoicePreview } from '@/api/invoices'
import { PdfDocumentPreview } from '@/components/pdf/PdfDocumentPreview'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { getErrorMessage } from '@/lib/error-utils'

function PreviewBody({ invoiceId }: { invoiceId: string }) {
  const { t } = useTranslation('sales')
  // Rendered fresh on every open: a draft follows its lines as they are now and is never cached.
  const query = useQuery({
    queryKey: ['invoices', 'preview', invoiceId],
    queryFn: () => fetchInvoicePreview(invoiceId),
    gcTime: 0,
    staleTime: 0,
    retry: false,
  })

  if (query.isError) {
    return (
      <Alert variant='destructive' data-testid='invoice-preview-error'>
        <AlertDescription>{getErrorMessage(query.error, t('invoices.detail.previewError'))}</AlertDescription>
      </Alert>
    )
  }
  if (!query.data) {
    return (
      <p className='text-sm text-muted-foreground' role='status' data-testid='invoice-preview-loading'>
        {t('invoices.detail.previewLoading')}
      </p>
    )
  }
  return (
    <PdfDocumentPreview
      pdf={query.data}
      title={t('invoices.detail.previewTitle')}
      fileName={`${t('invoices.detail.previewTitle')}.pdf`}
      testId='invoice-preview-frame'
    />
  )
}

/** The customer document of an invoice, before and after issuing. Read-only. */
export function InvoicePreviewDialog({
  invoiceId,
  open,
  onClose,
}: {
  invoiceId: string
  open: boolean
  onClose: () => void
}) {
  const { t } = useTranslation('sales')
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className='max-h-[95vh] overflow-y-auto sm:max-w-4xl' aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('invoices.detail.previewTitle')}</DialogTitle>
        </DialogHeader>
        {open && <PreviewBody invoiceId={invoiceId} />}
      </DialogContent>
    </Dialog>
  )
}
