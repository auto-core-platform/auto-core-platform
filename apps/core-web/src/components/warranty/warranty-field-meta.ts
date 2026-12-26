import type { WarrantyFieldKey } from '@/api/warranty-brands'

export type WarrantyFieldKind = 'auto' | 'prefilled' | 'text' | 'date' | 'int' | 'decimal' | 'partLine' | 'labourLine' | 'photo'

/** Mirrors the field catalog of the API, in its default order. */
export const WARRANTY_FIELD_KINDS: Record<WarrantyFieldKey, WarrantyFieldKind> = {
  vin: 'auto',
  firstRegistration: 'auto',
  orderNumber: 'auto',
  dealerNumber: 'auto',
  parts: 'auto',
  labourHours: 'auto',
  complaint: 'auto',
  causeCorrection: 'auto',
  claimedAmount: 'auto',
  mileage: 'prefilled',
  technician: 'prefilled',
  advisor: 'prefilled',
  repairStart: 'prefilled',
  repairEnd: 'prefilled',
  claimType: 'text',
  faultCode: 'text',
  causeCode: 'text',
  conditionCode: 'text',
  damageCode: 'text',
  labourCode: 'text',
  causingPart: 'partLine',
  mainLabour: 'labourLine',
  failureDate: 'date',
  photo: 'photo',
  approvalNumber: 'text',
  approvalMethod: 'text',
  approvalComment: 'text',
  resubmissionComment: 'text',
  externalWorkAmount: 'decimal',
  externalBillNumber: 'text',
  partFittedDate: 'date',
  partFittedMileage: 'int',
  originalInvoiceNumber: 'text',
}

export const WARRANTY_FIELD_KEYS = Object.keys(WARRANTY_FIELD_KINDS) as WarrantyFieldKey[]

/** `Fehlercode, Foto` */
export function fieldNames(keys: readonly WarrantyFieldKey[], name: (key: WarrantyFieldKey) => string): string {
  return keys.map(name).join(', ')
}
