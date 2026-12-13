import { useTranslation } from 'react-i18next'

/** Why a reserved booking has no hand-over action: the car is still in preparation. */
export function LoanerHandOverBlockedNote({ booking }: { booking: { status: string; loanerVehicleStatus?: string } }) {
  const { t } = useTranslation('workshop')
  if (booking.status !== 'RESERVED' || booking.loanerVehicleStatus !== 'PREPARATION') return null
  return (
    <p className='w-full text-sm text-muted-foreground' data-testid='loaner-handover-blocked'>
      {t('loaner.handOverBlockedPreparation')}
    </p>
  )
}
