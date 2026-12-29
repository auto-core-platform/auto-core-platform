import { useTranslation } from 'react-i18next'

import type { LoanerBooking } from '@/api/loaner-vehicles'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { loanerBookingActionId } from '@/features/actions/loaner-actions'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import type { LoanerBookingButtonProps } from '../use-loaner-page-actions'

/** The next steps of one row; a step that does not fit the booking's state does not show. */
export function LoanerRowActions({
  booking,
  buttonProps,
  steps,
}: {
  booking: LoanerBooking
  buttonProps: LoanerBookingButtonProps
  steps: ('handOver' | 'return' | 'extend' | 'contact')[]
}) {
  const { t } = useTranslation('workshop')
  const known = {
    handOver: { id: ENTITY_ACTION_IDS.loanerBookingHandOver, label: t('loaner.handOver') },
    return: { id: ENTITY_ACTION_IDS.loanerBookingReturn, label: t('loaner.return') },
    extend: { id: ENTITY_ACTION_IDS.loanerBookingExtend, label: t('loaner.extend') },
    contact: { id: ENTITY_ACTION_IDS.loanerBookingContact, label: t('loaner.contact.action') },
  }
  return steps.map((step) => (
    <RegistryActionByIdButton
      key={step}
      {...buttonProps}
      actionId={loanerBookingActionId(known[step].id, booking.id)}
      variant='outline'
      label={known[step].label}
    />
  ))
}
