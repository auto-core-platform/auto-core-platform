import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

/** Empty state for the rack select: explains why it is empty and links to Settings → Lagerorte. */
export function NoRackHint({ show }: { show: boolean }) {
  const { t } = useTranslation('inventory')
  if (!show) return null
  return (
    <p className="text-sm text-muted-foreground" data-testid="no-rack-hint">
      {t('tyreStorage.actionDialog.noRack')}{' '}
      <Link to="/settings/locations" className="inline-flex min-h-11 items-center font-medium text-primary underline">
        {t('tyreStorage.actionDialog.noRackLink')}
      </Link>
    </p>
  )
}
