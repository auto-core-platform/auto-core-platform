import type { TFunction } from 'i18next'
import { intakeSubmitReason, missingNewCustomerFields, type CanSubmitInput, type IntakeSubmitReason } from '@/features/workshop/intake-form'

import { INTAKE_FIELD_IDS } from './intake-field-ids'

const REASON_FIELD_IDS: Partial<Record<IntakeSubmitReason, string>> = {
  vehicleId: INTAKE_FIELD_IDS.vin,
  make: INTAKE_FIELD_IDS.make,
  model: INTAKE_FIELD_IDS.model,
  year: INTAKE_FIELD_IDS.year,
  odometer: INTAKE_FIELD_IDS.odometer,
  odometerInvalid: INTAKE_FIELD_IDS.odometer,
  fuel: INTAKE_FIELD_IDS.fuel,
  fuelRange: INTAKE_FIELD_IDS.fuel,
}

/** A tap on the reason line focuses the field it names; undefined when it names no single field. */
export function intakeReasonJump(input: CanSubmitInput, pending: boolean): (() => void) | undefined {
  const reason = intakeSubmitReason(input)
  if (pending || !reason) return undefined
  // Names, company and address only come from the new-customer fields.
  const fieldId = reason === 'names' || reason === 'companyName' || reason === 'address'
    ? INTAKE_FIELD_IDS[missingNewCustomerFields(input.newCustomer)[0] as 'firstName']
    : REASON_FIELD_IDS[reason]
  return fieldId ? () => document.getElementById(fieldId)?.focus() : undefined
}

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
    case 'vehicleId': return t('orderIntake.reason.vehicleId')
    case 'make': return t('orderIntake.reason.make')
    case 'model': return t('orderIntake.reason.model')
    case 'year': return t('orderIntake.reason.year')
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
