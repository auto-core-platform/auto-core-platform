import { AlertTriangle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'

export function PlannerLoadError({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation('workshop')
  const { t: tCommon } = useTranslation('common')
  return (
    <div role="alert" className="mx-auto mt-8 flex max-w-sm flex-col items-center gap-3 text-center">
      <AlertTriangle className="h-6 w-6 text-destructive" aria-hidden="true" />
      <p className="text-base font-semibold">{t('planner.page.loadError')}</p>
      <Button type="button" variant="outline" className="min-h-11" onClick={onRetry}>
        {tCommon('actions.retry')}
      </Button>
    </div>
  )
}
