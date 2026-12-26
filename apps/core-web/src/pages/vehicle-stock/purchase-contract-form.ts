import type { PurchaseContractState, SavePurchaseContractDetails } from '@/api/vehicle-purchase-contract'
import { INVALID_NUMBER } from '@/lib/number-field'

export type PurchaseContractForm = {
  payment_way: '' | NonNullable<SavePurchaseContractDetails['payment_way']>
  loan: '' | 'yes' | 'no'
  loan_bank: string
  loan_amount: string
  known_accidents: string
  known_defects: string
  key_count: string
  handed_over_documents: string
}

export type PurchaseContractGap = 'paymentWay' | 'loan' | 'loanDetails' | 'keyCount' | 'mileage'

function loanAnswer(open: boolean | null): PurchaseContractForm['loan'] {
  if (open === null) return ''
  return open ? 'yes' : 'no'
}

export function contractFormFrom(details: PurchaseContractState['details']): PurchaseContractForm {
  return {
    payment_way: details.payment_way ?? '',
    loan: loanAnswer(details.loan_open),
    loan_bank: details.loan_bank ?? '',
    loan_amount: details.loan_amount ?? '',
    known_accidents: details.known_accidents ?? '',
    known_defects: details.known_defects ?? '',
    key_count: details.key_count === null ? '' : String(details.key_count),
    handed_over_documents: details.handed_over_documents ?? '',
  }
}

function isNumber(value: string): boolean {
  return value !== '' && value !== INVALID_NUMBER && Number.isFinite(Number(value))
}

function loanIncomplete(form: PurchaseContractForm): boolean {
  return form.loan === 'yes' && (!form.loan_bank.trim() || !isNumber(form.loan_amount) || Number(form.loan_amount) <= 0)
}

/** The first thing that still keeps the contract from being printed, or null. */
export function contractGap(form: PurchaseContractForm, mileage: number | null): PurchaseContractGap | null {
  const gaps: Array<[boolean, PurchaseContractGap]> = [
    [mileage === null, 'mileage'],
    [form.payment_way === '', 'paymentWay'],
    [form.loan === '', 'loan'],
    [loanIncomplete(form), 'loanDetails'],
    [!isNumber(form.key_count), 'keyCount'],
  ]
  return gaps.find(([missing]) => missing)?.[1] ?? null
}

/** What the card shows, as it is stored; an answer that is still missing or unreadable is `null`. */
export function contractPayload(form: PurchaseContractForm): SavePurchaseContractDetails {
  const loanOpen = form.loan === '' ? null : form.loan === 'yes'
  const amount = loanOpen && isNumber(form.loan_amount) && Number(form.loan_amount) > 0 ? Number(form.loan_amount) : null
  return {
    payment_way: form.payment_way || null,
    loan_open: loanOpen,
    loan_bank: loanOpen ? form.loan_bank.trim() || null : null,
    loan_amount: amount,
    known_accidents: form.known_accidents.trim() || null,
    known_defects: form.known_defects.trim() || null,
    key_count: isNumber(form.key_count) ? Number(form.key_count) : null,
    handed_over_documents: form.handed_over_documents.trim() || null,
  }
}
