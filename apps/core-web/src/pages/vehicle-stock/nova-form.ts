import type { RecordVehicleNovaStatus, VehicleNovaEntry } from '@/api/vehicle-nova-status'
import { INVALID_NUMBER } from '@/lib/number-field'

export const NOVA_STATUSES = ['UNKNOWN', 'NOT_PAID', 'PAID', 'EXEMPT'] as const
export const NOVA_SOURCES = ['PURCHASE', 'OWN_SALE', 'DEALER_REGISTRATION', 'MANUAL'] as const

export type NovaForm = {
  status: VehicleNovaEntry['status']
  paid_on: string
  amount: string
  source: NonNullable<VehicleNovaEntry['source']> | ''
  reason: string
}

export const emptyNovaForm = (status: NovaForm['status']): NovaForm => ({
  status,
  paid_on: '',
  amount: '',
  source: status === 'PAID' ? 'MANUAL' : '',
  reason: '',
})

/** What is still missing, as a translation key suffix, or null when the form can be saved. */
export function novaFormGap(form: NovaForm, dateInvalid: boolean): 'paid' | 'reason' | 'values' | null {
  if (form.status === 'PAID') {
    if (dateInvalid || form.amount === INVALID_NUMBER) return 'values'
    return form.paid_on && form.source ? null : 'paid'
  }
  if (form.status === 'EXEMPT') return form.reason.trim() ? null : 'reason'
  return null
}

/** Only the fields of the chosen status are sent. */
export function novaPayload(form: NovaForm): RecordVehicleNovaStatus {
  if (form.status === 'PAID') {
    return {
      status: form.status,
      paid_on: form.paid_on,
      amount: form.amount ? Number(form.amount) : undefined,
      source: form.source || undefined,
    }
  }
  if (form.status === 'EXEMPT') return { status: form.status, reason: form.reason.trim() }
  return { status: form.status }
}
