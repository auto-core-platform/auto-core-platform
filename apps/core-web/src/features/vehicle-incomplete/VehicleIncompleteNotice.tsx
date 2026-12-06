import { AlertTriangle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { isVehicleIncomplete } from './vehicle-incomplete'

type Props = {
  vehicle: { id: string; make?: string | null; model?: string | null; year?: number | null }
  /** On the vehicle record itself the fields are edited in place: no link. */
  linkToVehicle?: boolean
}

export function VehicleIncompleteNotice({ vehicle, linkToVehicle = true }: Props) {
  const { t } = useTranslation('common')
  if (!isVehicleIncomplete(vehicle)) return null
  return (
    <div
      role='status'
      data-testid='vehicle-incomplete-notice'
      className='flex flex-wrap items-center gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm'
    >
      <AlertTriangle className='h-4 w-4 shrink-0' aria-hidden />
      <span className='font-medium'>{t('vehicleIncomplete.title')}</span>
      {linkToVehicle ? (
        <Link className='underline max-sm:inline-flex max-sm:min-h-11 max-sm:items-center' to={`/vehicles/${vehicle.id}`}>
          {t('vehicleIncomplete.action')}
        </Link>
      ) : null}
    </div>
  )
}
