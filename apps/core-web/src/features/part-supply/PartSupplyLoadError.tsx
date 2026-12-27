import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { usePartSupplyState } from './part-supply-context'

/** Without this, a failed load would read as "nothing is on order". */
export function PartSupplyLoadError() {
  const { t } = useTranslation('workshop')
  const state = usePartSupplyState()
  if (!state?.isError) return null
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
      <span>{t('partSupply.loadFailed')}</span>
      <Button type="button" variant="outline" size="sm" className="max-md:min-h-11" data-action-exempt="ui-state" onClick={state.retry}>
        {t('partSupply.retry')}
      </Button>
    </div>
  )
}
