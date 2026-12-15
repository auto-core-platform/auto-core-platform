import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { InlineRackCreate } from './InlineRackCreate'

type Props = {
  show: boolean
  otherRacksOnly?: boolean
  /** Einlagern dialog: create the rack inline (draft stays) and select it, instead of leaving for Lagerorte. */
  onRackCreated?: (locationId: string) => void
}

/** Empty state for the rack select: no rack exists yet (create inline or link to Lagerorte) or only the current one does. */
export function NoRackHint({ show, otherRacksOnly = false, onRackCreated }: Props) {
  const { t } = useTranslation('inventory')
  if (!show) return null
  if (otherRacksOnly) {
    return <p className="text-sm text-muted-foreground" data-testid="no-rack-hint">{t('tyreStorage.actionDialog.noOtherRack')}</p>
  }
  const link = (
    <Link to="/settings/locations" className="inline-flex min-h-11 items-center font-medium text-primary underline">
      {t('tyreStorage.actionDialog.noRackLink')}
    </Link>
  )
  return (
    <div className="space-y-2" data-testid="no-rack-hint">
      <p className="text-sm text-muted-foreground">
        {t('tyreStorage.actionDialog.noRack')}{' '}
        {onRackCreated ? null : link}
      </p>
      {onRackCreated && <InlineRackCreate fallback={link} onCreated={onRackCreated} />}
    </div>
  )
}
