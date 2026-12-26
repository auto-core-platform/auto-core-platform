import type { VehicleSaleFinancing, VehicleSaleFinancingInput, VehicleSaleFinancingKind, VehicleSaleFinancingState } from '@/api/vehicle-sale-financing'
import type { Customer } from '@/api/types'
import { INVALID_NUMBER } from '@/lib/number-field'

export const FINANCING_KINDS: readonly VehicleSaleFinancingKind[] = ['LOAN', 'LEASING']
export const FINANCING_STATES: readonly VehicleSaleFinancingState[] = ['REQUESTED', 'APPROVED', 'REFUSED', 'PAPERS_SENT', 'PAID_OUT']

export type FinancingDraft = {
  kind: VehicleSaleFinancingKind
  state: VehicleSaleFinancingState
  bankName: string
  amount: string
  company: Customer | null
  driver: Customer | null
  contractNumber: string
  validUntil: string
  endsOn: string
  handoverOn: string
}

const day = (value: string | null | undefined) => value?.slice(0, 10) ?? ''

/** The buyer so far is the driver of a new leasing sale; the company is chosen by the user. */
export function financingDraft(financing: VehicleSaleFinancing | null | undefined, buyer: Customer | null): FinancingDraft {
  const leasing = financing?.kind === 'LEASING'
  return {
    kind: financing?.kind ?? 'LOAN',
    state: financing?.state ?? 'REQUESTED',
    bankName: financing?.bank_name ?? '',
    amount: financing?.financed_amount != null ? String(Number(financing.financed_amount)) : '',
    company: leasing ? buyer : null,
    driver: leasing ? ((financing.driver as Customer | null) ?? null) : buyer,
    contractNumber: financing?.contract_number ?? '',
    validUntil: day(financing?.approval_valid_until),
    endsOn: day(financing?.contract_ends_on),
    handoverOn: day(financing?.planned_handover_on),
  }
}

export type FinancingBlocker = 'bank' | 'amount' | 'amountTooHigh' | 'company' | 'driver' | 'sameParty'

export function financingBlocker(draft: FinancingDraft, price: number): FinancingBlocker | null {
  if (draft.kind === 'LOAN') {
    if (!draft.bankName.trim()) return 'bank'
    const amount = Number(draft.amount)
    if (draft.amount === INVALID_NUMBER || !(amount > 0)) return 'amount'
    return amount > price ? 'amountTooHigh' : null
  }
  if (!draft.company) return 'company'
  if (!draft.driver) return 'driver'
  return draft.company.id === draft.driver.id ? 'sameParty' : null
}

export function financingInput(draft: FinancingDraft): VehicleSaleFinancingInput {
  const common = {
    kind: draft.kind,
    state: draft.state,
    contract_number: draft.contractNumber.trim() || null,
    approval_valid_until: draft.validUntil || null,
    contract_ends_on: draft.endsOn || null,
    planned_handover_on: draft.handoverOn || null,
  }
  return draft.kind === 'LOAN'
    ? { ...common, bank_name: draft.bankName.trim(), financed_amount: Number(draft.amount) }
    : { ...common, leasing_company_id: draft.company?.id, driver_customer_id: draft.driver?.id }
}

/** The person behind a sale: the driver of a leasing sale, else the buyer. */
export function privateParty(sale: { financing?: VehicleSaleFinancing | null } | undefined, buyer: Customer | null): Customer | null {
  return (sale?.financing?.driver as Customer | null | undefined) ?? buyer
}
