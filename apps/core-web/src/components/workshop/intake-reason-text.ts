import type { TFunction } from 'i18next'
import { intakeSubmitReason, missingIntakeFields, missingNewCustomerFields, type CanSubmitInput, type IntakeSubmitReason } from '@/features/workshop/intake-form'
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
  if (!reason) return null
  // The customer's missing fields are named one by one where known.
  if (reason === 'incomplete' || reason === 'address') return customerBlocked ?? t('orderIntake.reason.names')
  if (reason === 'names' || reason === 'companyName') return customerBlocked ?? t(`orderIntake.reason.${reason}`)
  return t(`orderIntake.reason.${reason}`)
}

/** AUT-4044: "Pflichtfelder fehlen: Marke, Modell" when more than one field of a group is empty, else null. */
function missingFieldsText(t: TFunction<'workshop'>, input: CanSubmitInput): string | null {
  const fields = missingIntakeFields(input)
  if (fields.length < 2) return null
  const labels = {
    vehicleId: () => `${t('orderIntake.vinPlaceholder')}/${t('orderIntake.platePlaceholder')}`,
    make: () => t('orderIntake.makePlaceholder'),
    model: () => t('orderIntake.modelPlaceholder'),
    odometer: () => t('orderIntake.odometerPlaceholder'),
    fuel: () => t('orderIntake.fuelPlaceholder'),
  }
  return t('orderIntake.blocked.customerFields', { fields: fields.map((field) => labels[field]()).join(', ') })
}

/** Reason line for the intake dialog: the missing fields, else the owner's block-override reason. */
export function intakeSubmitReasonText(t: TFunction<'workshop'>, input: CanSubmitInput, overrideReasonMissing: boolean, customerBlocked?: string): string | null {
  return (
    missingFieldsText(t, input) ??
    intakeReasonText(t, intakeSubmitReason(input) ?? (overrideReasonMissing ? 'override' : null), customerBlocked)
  )
}

/** An unconfirmed unusually long loaner period holds the order back too (AUT-4002). */
export function withLoanerConfirmGate(t: TFunction<'workshop'>, submit: { disabled: boolean; reason: string | null }, confirmMissing: boolean) {
  if (!confirmMissing) return submit
  return { disabled: true, reason: submit.reason ?? t('loaner.longPeriod.required') }
}
