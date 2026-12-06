import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

/** Empty state for the rack select: no rack exists yet (link to Lagerorte) or only the current one does. */
export function NoRackHint({ show, otherRacksOnly = false }: { show: boolean; otherRacksOnly?: boolean }) {
  const { t } = useTranslation('inventory')
  if (!show) return null
  if (otherRacksOnly) {
    return <p className="text-sm text-muted-foreground" data-testid="no-rack-hint">{t('tyreStorage.actionDialog.noOtherRack')}</p>
  }
  return (
    <p className="text-sm text-muted-foreground" data-testid="no-rack-hint">
      {t('tyreStorage.actionDialog.noRack')}{' '}
      <Link to="/settings/locations" className="inline-flex min-h-11 items-center font-medium text-primary underline">
        {t('tyreStorage.actionDialog.noRackLink')}
      </Link>
    </p>
  )
}
