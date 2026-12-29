import type { TFunction } from 'i18next'
import { intakeSubmitReason, type CanSubmitInput, type IntakeSubmitReason } from '@/features/workshop/intake-form'

/** The one short line under the disabled "Auftrag anlegen" / quick-register button. */
export function intakeReasonText(t: TFunction<'workshop'>, reason: IntakeSubmitReason | 'override' | null, customerBlocked?: string): string | null {
  switch (reason) {
    case 'incomplete':
    case 'address':
      return customerBlocked ?? t('orderIntake.reason.names')
    case 'registration': return t('orderIntake.reason.registration')
    case 'vehicle': return t('orderIntake.reason.vehicle')
    case 'noCustomer': return t('orderIntake.reason.noCustomer')
    case 'vehicleData': return t('orderIntake.reason.vehicleData')
    case 'customer': return t('orderIntake.reason.customer')
    case 'names': return customerBlocked ?? t('orderIntake.reason.names')
    case 'companyName': return customerBlocked ?? t('orderIntake.reason.companyName')
    case 'odometer': return t('orderIntake.reason.odometer')
    case 'odometerInvalid': return t('orderIntake.reason.odometerInvalid')
    case 'fuelRange': return t('orderIntake.reason.fuelRange')
    case 'fuel': return t('orderIntake.reason.fuel')
    case 'override': return t('orderIntake.reason.override')
    default: return null
  }
}

/** Reason line for the intake dialog: the first missing field, else the owner's block-override reason. */
export function intakeSubmitReasonText(t: TFunction<'workshop'>, input: CanSubmitInput, overrideReasonMissing: boolean, customerBlocked?: string): string | null {
  return intakeReasonText(t, intakeSubmitReason(input) ?? (overrideReasonMissing ? 'override' : null), customerBlocked)
}
