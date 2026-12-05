import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useRetryAccess } from './use-access'

/** The permission answer could not be loaded: one short line and a retry, never an endless loader. */
export function AccessLoadFailed() {
  const { t } = useTranslation('common')
  const retry = useRetryAccess()
  return (
    <div role="alert" className="flex min-h-[40vh] flex-col items-center justify-center gap-3 px-4 text-center">
      <p className="text-sm text-muted-foreground">{t('access.loadFailed')}</p>
      <Button type="button" variant="outline" className="min-h-11" onClick={retry}>
        {t('actions.retry')}
      </Button>
    </div>
  )
}
