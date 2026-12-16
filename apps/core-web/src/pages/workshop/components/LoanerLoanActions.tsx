import { useTranslation } from 'react-i18next'

import type { LoanerBooking } from '@/api/loaner-vehicles'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { loanerBookingActionId } from '@/features/actions/loaner-actions'
import type { LoanerBookingButtonProps } from '../use-loaner-page-actions'

/** Return and extend of a loan in progress (same registry actions, gate and dialogs as the booking list). */
export function LoanerLoanActions({
  booking,
  vehicleName,
  buttonProps,
}: {
  booking: LoanerBooking
  vehicleName: string
  buttonProps: LoanerBookingButtonProps
}) {
  const { t } = useTranslation('workshop')
  return (
    <div className='flex flex-wrap gap-2'>
      <RegistryActionByIdButton
        {...buttonProps}
        actionId={loanerBookingActionId(ENTITY_ACTION_IDS.loanerBookingReturn, booking.id)}
        variant='outline'
        className='min-h-11 md:min-h-0'
        label={t('loaner.return')}
        aria-label={t('loaner.availability.returnAria', { name: vehicleName })}
      />
      <RegistryActionByIdButton
        {...buttonProps}
        actionId={loanerBookingActionId(ENTITY_ACTION_IDS.loanerBookingExtend, booking.id)}
        variant='outline'
        className='min-h-11 md:min-h-0'
        label={t('loaner.extend')}
        aria-label={t('loaner.availability.extendAria', { name: vehicleName })}
      />
    </div>
  )
}
