import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { fetchWorkshopEstimatePreview, type WorkshopEstimateVersionSummary } from '@/api/workshop-estimates'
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
  // The HTML is the server's rendering of the draft. It runs in an empty sandbox: no scripts, no navigation.
  return (
    <iframe
      sandbox=''
      srcDoc={query.data.html}
      title={t('estimateCard.previewFrameTitle', { version: version.version })}
      className='h-[60vh] w-full rounded-md border'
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
  // Keeps the title filled while the dialog fades out after `version` became null.
  const [shown, setShown] = useState(version)
  if (version && version !== shown) setShown(version)
  return (
    <Dialog open={version !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='sm:max-w-4xl' aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('estimateCard.previewTitle', { version: shown?.version })}</DialogTitle>
        </DialogHeader>
        {version && <PreviewBody key={version.id} version={version} />}
      </DialogContent>
    </Dialog>
  )
}
