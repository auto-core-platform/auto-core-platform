import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { fetchWorkshopEstimatePreview, type WorkshopEstimate, type WorkshopEstimateVersionSummary } from '@/api/workshop-estimates'
import { PdfDocumentPreview } from '@/components/pdf/PdfDocumentPreview'
import { EstimateSendBlockerNote } from '@/components/workshop/EstimateSendBlockerNote'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { getErrorMessage } from '@/lib/error-utils'

function PreviewBody({ version }: { version: WorkshopEstimateVersionSummary }) {
  const { t } = useTranslation('workshop')
  // Rendered fresh on every open: the preview follows the order lines as they are now and is never cached.
  const query = useQuery({
    queryKey: ['workshop', 'estimates', 'preview', version.id],
    queryFn: () => fetchWorkshopEstimatePreview(version.id),
    gcTime: 0,
    staleTime: 0,
    retry: false,
  })

  if (query.isError) {
    return (
      <Alert variant='destructive' data-testid='estimate-preview-error'>
        <AlertDescription>{getErrorMessage(query.error, t('estimateCard.previewError'))}</AlertDescription>
      </Alert>
    )
  }
  if (!query.data) {
    return (
      <p className='text-sm text-muted-foreground' role='status' data-testid='estimate-preview-loading'>
        {t('estimateCard.previewLoading')}
      </p>
    )
  }
  return (
    <PdfDocumentPreview
      pdf={query.data}
      title={t('estimateCard.previewFrameTitle', { version: version.version })}
      fileName={`${t('estimateCard.previewTitle', { version: version.version })}.pdf`}
      testId='estimate-preview-frame'
    />
  )
}

/** The unsent draft as the customer will see it. Read-only: closing it leaves status, number and snapshot untouched. */
export function EstimatePreviewDialog({
  version,
  blockers = [],
  onClose,
}: {
  version: WorkshopEstimateVersionSummary | null
  /** AUT-4774: what still keeps the draft from being sent. */
  blockers?: WorkshopEstimate['customer_send_blockers']
  onClose: () => void
}) {
  const { t } = useTranslation('workshop')
  // Keeps the title filled while the dialog fades out after `version` became null.
  const [shown, setShown] = useState(version)
  if (version && version !== shown) setShown(version)
  return (
    <Dialog open={version !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='max-h-[95vh] overflow-y-auto sm:max-w-4xl' aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('estimateCard.previewTitle', { version: shown?.version })}</DialogTitle>
        </DialogHeader>
        {version && <EstimateSendBlockerNote blockers={blockers} testId='estimate-preview-send-blockers' />}
        {version && <PreviewBody key={version.id} version={version} />}
      </DialogContent>
    </Dialog>
  )
}
