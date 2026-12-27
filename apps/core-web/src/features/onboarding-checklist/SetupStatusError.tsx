import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'

export function SetupStatusError({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation('common')
  return (
    <div className="flex flex-wrap items-center justify-between gap-2" role="alert">
      <p className="text-sm">{t('onboarding.loadFailed')}</p>
      <Button type="button" data-action-exempt="ui-state" variant="outline" className="min-h-11" onClick={onRetry}>
        {t('onboarding.retry')}
      </Button>
    </div>
  )
}
