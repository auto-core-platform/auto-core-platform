import { useTranslation } from 'react-i18next'
import { AlertTriangle } from 'lucide-react'
import { Button } from '@/components/ui/button'

export function WorkshopBoardLoadError({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation('workshop')
  const { t: tCommon } = useTranslation('common')

  return (
    <div role="alert" className="mx-auto mt-8 flex max-w-sm flex-col items-center gap-3 text-center">
      <div className="rounded-full bg-destructive/10 p-3">
        <AlertTriangle className="h-6 w-6 text-destructive" aria-hidden="true" />
      </div>
      <p className="text-base font-semibold">{t('board.loadError.title')}</p>
      <p className="text-sm text-muted-foreground">{t('board.loadError.description')}</p>
      <Button type="button" variant="outline" className="min-h-11" onClick={onRetry}>
        {tCommon('actions.retry')}
      </Button>
    </div>
  )
}
