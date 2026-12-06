import { AlertTriangle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Alert } from '@/components/ui/alert'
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
    <Alert data-testid='vehicle-incomplete-notice' className='py-2'>
      <AlertTriangle className='h-4 w-4' aria-hidden />
      <div className='flex flex-wrap items-center gap-2'>
        <span className='font-medium'>{t('vehicleIncomplete.title')}</span>
        {linkToVehicle ? (
          <Link className='underline max-sm:inline-flex max-sm:min-h-11 max-sm:items-center' to={`/vehicles/${vehicle.id}`}>
            {t('vehicleIncomplete.action')}
          </Link>
        ) : null}
      </div>
    </Alert>
  )
}
