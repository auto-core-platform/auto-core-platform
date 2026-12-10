import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { fetchWorkshopEstimatePreviewPdf, type WorkshopEstimateVersionSummary } from '@/api/workshop-estimates'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useObjectUrl } from '@/hooks/useObjectUrl'
import { getErrorMessage } from '@/lib/error-utils'

function PreviewBody({ version }: { version: WorkshopEstimateVersionSummary }) {
  const { t } = useTranslation('workshop')
  // Rendered fresh on every open: the preview follows the order lines as they are now and is never cached.
  const query = useQuery({
    queryKey: ['workshop', 'estimates', 'preview', version.id],
    queryFn: () => fetchWorkshopEstimatePreviewPdf(version.id),
    gcTime: 0,
    staleTime: 0,
    retry: false,
  })
  const url = useObjectUrl(query.data)

  if (query.isError) {
    return (
      <Alert variant='destructive' data-testid='estimate-preview-error'>
        <AlertDescription>{getErrorMessage(query.error, t('estimateCard.previewError'))}</AlertDescription>
      </Alert>
    )
  }
  if (!url) {
    return (
      <p className='text-sm text-muted-foreground' role='status' data-testid='estimate-preview-loading'>
        {t('estimateCard.previewLoading')}
      </p>
    )
  }
  return (
    <iframe
      src={url}
      title={t('estimateCard.previewFrameTitle', { version: version.version })}
      className='h-[70vh] w-full rounded-md border bg-muted/30'
      data-testid='estimate-preview-frame'
    />
  )
}

/** The unsent draft as the customer will see it. Read-only: closing it leaves status, number and snapshot untouched. */
export function EstimatePreviewDialog({
  version,
  onClose,
}: {
  version: WorkshopEstimateVersionSummary | null
  onClose: () => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <Dialog open={version !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='sm:max-w-4xl'>
        <DialogHeader>
          <DialogTitle>{t('estimateCard.previewTitle', { version: version?.version })}</DialogTitle>
          <DialogDescription>{t('estimateCard.previewDescription')}</DialogDescription>
        </DialogHeader>
        {version && <PreviewBody key={version.id} version={version} />}
      </DialogContent>
    </Dialog>
  )
}
