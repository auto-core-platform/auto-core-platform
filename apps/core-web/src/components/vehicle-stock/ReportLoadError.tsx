import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { translateApiError } from '@/api/api-error'

export function ReportLoadError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t } = useTranslation('vehicleStock')
  return (
    <div role="alert" className="flex flex-col gap-3 rounded-md border border-destructive/40 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="text-sm">
        <p className="font-medium text-destructive">{t('reports.loadError.title')}</p>
        <p className="text-muted-foreground">{translateApiError(error)}</p>
      </div>
      <Button type="button" variant="outline" className="min-h-11" onClick={onRetry}>{t('reports.loadError.retry')}</Button>
    </div>
  )
}
