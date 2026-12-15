import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

/** Shown when no due suggestion exists because the vehicle has no first registration. */
export function PickerlFirstRegistrationMissing({ vehicleId }: { vehicleId: string }) {
  const { t } = useTranslation('vehicles')
  return (
    <p className='text-sm text-muted-foreground' role='status' data-testid='pickerl-first-registration-missing'>
      {t('recordPickerlDialog.firstRegistrationMissing')}{' '}
      <Link
        to={`/vehicles/${encodeURIComponent(vehicleId)}`}
        className='inline-flex min-h-11 items-center underline'
        target='_blank'
        rel='noreferrer'
      >
        {t('recordPickerlDialog.firstRegistrationLink')}
      </Link>
    </p>
  )
}
