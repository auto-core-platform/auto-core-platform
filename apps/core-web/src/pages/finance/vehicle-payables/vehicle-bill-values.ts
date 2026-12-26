import type { EnterVehicleBill, VehicleBillDecision } from '@/api/vehicle-purchase-bills'
import { readAmount } from '@/lib/amount-input'

export type BillValues = {
    invoiceNumber: string
    invoiceDate: string
    net: string
    vat: string
    decision: VehicleBillDecision
    file: File | null
}

export type BillBlockReason = 'number' | 'date' | 'amount' | 'file'

/** Bill minus received price in euros, undefined while the amounts are unreadable. */
export function billDifference(values: BillValues, purchasePrice: string): number | undefined {
    const net = readAmount(values.net)
    const vat = readAmount(values.vat)
    if (net == null || vat == null || net <= 0 || vat < 0) return undefined
    return Math.round((net + vat - Number(purchasePrice)) * 100) / 100
}

/** Why the bill cannot be saved yet; the server checks all of it again. */
export function billBlockReason(values: BillValues, purchasePrice: string): BillBlockReason | null {
    if (!values.invoiceNumber.trim()) return 'number'
    if (!values.invoiceDate) return 'date'
    if (billDifference(values, purchasePrice) === undefined) return 'amount'
    return values.file ? null : 'file'
}

export function toBill(values: BillValues, file: File): EnterVehicleBill {
    return {
        invoiceNumber: values.invoiceNumber.trim(),
        invoiceDate: values.invoiceDate,
        net: readAmount(values.net) ?? 0,
        vat: readAmount(values.vat) ?? 0,
        decision: values.decision,
        file,
    }
}
