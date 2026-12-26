import type { SaveVehicleLoan, VehicleLoanView } from '@/api/vehicle-loans'
import { amountToText, readAmount } from '@/lib/amount-input'

export type LoanForm = { bank: string; contractNumber: string; amount: string; validUntil: string }

export type LoanBlockReason = 'bank' | 'contractNumber' | 'amount' | 'amountRequired'

const text = (value: string | null | undefined) => value ?? ''

/** The stored financing, or what the seller declared in the contract. */
export function loanFormFrom(view: VehicleLoanView): LoanForm {
    const { record, declared } = view
    const amount = record ? record.amount : declared?.amount
    return {
        bank: text(record ? record.bank : declared?.bank),
        contractNumber: text(record?.contract_number),
        amount: amount ? amountToText(amount) : '',
        validUntil: text(record?.valid_until),
    }
}

function amountBlock(form: LoanForm, amountKnown: boolean): LoanBlockReason | null {
    if (!form.amount.trim()) return amountKnown ? 'amountRequired' : null
    const amount = readAmount(form.amount)
    return amount != null && amount > 0 ? null : 'amount'
}

/** Why the form cannot be saved yet; the server checks all of it again. */
export function loanBlockReason(form: LoanForm, view: VehicleLoanView): LoanBlockReason | null {
    if (!form.bank.trim()) return 'bank'
    if (!form.contractNumber.trim()) return 'contractNumber'
    return amountBlock(form, Boolean(view.record?.amount))
}

export function toLoanInput(form: LoanForm): SaveVehicleLoan {
    const amount = readAmount(form.amount)
    return {
        bank: form.bank.trim(),
        contract_number: form.contractNumber.trim(),
        ...(amount ? { amount } : {}),
        ...(form.validUntil ? { valid_until: form.validUntil } : {}),
    }
}
