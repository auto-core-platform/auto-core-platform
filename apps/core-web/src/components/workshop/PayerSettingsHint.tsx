import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useAccess } from '@/access/use-access'

/** AUT-3911: a warranty or goodwill payer is missing: says so, with the way to fix it for who may. */
export function PayerSettingsHint({ ambiguous = false }: { ambiguous?: boolean }) {
  const { t } = useTranslation('workshop')
  const canEdit = useAccess().permissions.has('finance.settings.update')
  if (ambiguous) {
    return <p role="alert" className="text-sm text-warning">{t('whoPays.ambiguous')}</p>
  }
  return (
    <p role="alert" className="flex flex-wrap items-center gap-x-2 text-sm text-warning">
      <span>{t('whoPays.missing')}</span>
      {canEdit ? (
        <Link to="/settings/finance" className="inline-flex min-h-11 items-center underline underline-offset-4">
          {t('whoPays.settingsLink')}
        </Link>
      ) : (
        <span>{t('whoPays.askAdmin')}</span>
      )}
    </p>
  )
}
