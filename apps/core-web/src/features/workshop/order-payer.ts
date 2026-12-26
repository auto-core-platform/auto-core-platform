import type { components } from '@/api/generated/openapi'

export type PayerProposal = components['schemas']['PayerProposalResponseDto']
export type PayerMissingField = 'address' | 'vat_id'
export type PayerSourceKey = 'VEHICLE' | 'CUSTOMER_DEFAULT' | 'CUSTOMER'

export type PayerOption = {
  /** Null: the ordering customer pays. */
  id: string | null
  /** Null for the ordering customer, who is named by the label "customer pays". */
  name: string | null
  source: PayerSourceKey
  missing: PayerMissingField[]
}

/** The payers a new order can take with one click: the one on the car, the customer default, the customer. */
export function buildPayerOptions(proposal: PayerProposal, customerId: string): PayerOption[] {
  const options: PayerOption[] = []
  const add = (payer: PayerProposal['customer_default'], source: PayerSourceKey) => {
    if (!payer) return
    const self = payer.customer_id === customerId
    const id = self ? null : payer.customer_id
    if (options.some((option) => option.id === id)) return
    options.push({ id, name: self ? null : payer.name, source, missing: self ? [] : payer.missing_fields })
  }
  add(proposal.vehicle_payer, 'VEHICLE')
  add(proposal.customer_default, 'CUSTOMER_DEFAULT')
  if (!options.some((option) => option.id === null)) {
    options.push({ id: null, name: null, source: 'CUSTOMER', missing: [] })
  }
  return options
}

/** Without a payer on the car (valid or ended) the order screen stays as it was. */
export function hasCarPayer(proposal: PayerProposal | undefined): proposal is PayerProposal {
  return Boolean(proposal && (proposal.vehicle_payer || proposal.expired))
}

type PayerCustomerFields = {
  type?: string | null
  address_street?: string | null
  address_zip?: string | null
  address_city?: string | null
  vat_id?: string | null
}

/** What a company payer lacks for a company invoice; mirrors the server's `collectPayerMissingFields`. */
export function payerMissingFields(payer: PayerCustomerFields | null | undefined): PayerMissingField[] {
  if (payer?.type !== 'COMPANY') return []
  const blank = (value: string | null | undefined) => !value?.trim()
  const missing: PayerMissingField[] = []
  if ([payer.address_street, payer.address_zip, payer.address_city].some(blank)) missing.push('address')
  if (blank(payer.vat_id)) missing.push('vat_id')
  return missing
}
