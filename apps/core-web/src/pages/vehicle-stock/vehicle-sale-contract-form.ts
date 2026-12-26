import type { VehicleSale } from '@/api/vehicle-stock'

/** The Kaufvertrag entries of a sale as the form edits them (AUT-3587). */
export type VehicleSaleContractValues = {
  knownDefects: string
  shorteningReason: string
  warrantyExcluded: boolean
  euNoticeShown: boolean
  previousOwners: string
  handoverItems: string
  paymentMethod: string
  paymentTerms: string
  oralPromises: string
}

export const EMPTY_CONTRACT_VALUES: VehicleSaleContractValues = {
  knownDefects: '',
  shorteningReason: '',
  warrantyExcluded: false,
  euNoticeShown: false,
  previousOwners: '',
  handoverItems: '',
  paymentMethod: '',
  paymentTerms: '',
  oralPromises: '',
}

export function storedContractValues(sale: VehicleSale): VehicleSaleContractValues {
  return {
    knownDefects: sale.known_defects ?? '',
    shorteningReason: sale.shortening_reason ?? '',
    warrantyExcluded: sale.warranty_excluded ?? false,
    euNoticeShown: sale.eu_warranty_notice_shown ?? false,
    previousOwners: sale.previous_owner_count?.toString() ?? '',
    handoverItems: sale.handover_items ?? '',
    paymentMethod: sale.payment_method_note ?? '',
    paymentTerms: sale.payment_terms_note ?? '',
    oralPromises: sale.oral_promises ?? '',
  }
}

/** The request fields; an exclusion is only sent as set while the buyer can agree to one. */
export function contractFacts(values: VehicleSaleContractValues, excludable: boolean) {
  return {
    known_defects: values.knownDefects || null,
    shortening_reason: values.shorteningReason || null,
    warranty_excluded: excludable && values.warrantyExcluded,
    eu_warranty_notice_shown: values.euNoticeShown,
    previous_owner_count: values.previousOwners === '' ? null : Number(values.previousOwners),
    handover_items: values.handoverItems || null,
    payment_method_note: values.paymentMethod || null,
    payment_terms_note: values.paymentTerms || null,
    oral_promises: values.oralPromises || null,
  }
}

export type VehicleSaleContractFacts = ReturnType<typeof contractFacts>
