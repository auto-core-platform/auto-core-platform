import type { RecordVehiclePayment, VehiclePayableDetail } from '@/api/vehicle-payables'
import { readAmount } from '@/lib/amount-input'

export type PaymentValues = {
    method: RecordVehiclePayment['method']
    amount: string
    paidAt: string
    receiptNumber: string
    invoiceId: string
    note: string
}

export type PaymentBlockReason = 'noInvoice' | 'invoice' | 'amount' | 'tooHigh' | 'date' | 'receipt'

function offsetBlock(values: PaymentValues, payable: VehiclePayableDetail): PaymentBlockReason | null {
    if (values.method !== 'OFFSET') return null
    if (payable.offset_invoices.length === 0) return 'noInvoice'
    return values.invoiceId ? null : 'invoice'
}

function amountBlock(values: PaymentValues, payable: VehiclePayableDetail): PaymentBlockReason | null {
    const amount = readAmount(values.amount)
    if (amount == null || amount <= 0) return 'amount'
    const invoice = payable.offset_invoices.find((row) => row.id === values.invoiceId)
    const limit = Math.min(Number(payable.seller_open_amount), invoice ? Number(invoice.outstanding) : Infinity)
    return amount > limit ? 'tooHigh' : null
}

/** Why the payment cannot be saved yet; the server checks all of it again. */
export function paymentBlockReason(values: PaymentValues, payable: VehiclePayableDetail): PaymentBlockReason | null {
    const reason = offsetBlock(values, payable) ?? amountBlock(values, payable)
    if (reason) return reason
    if (!values.paidAt) return 'date'
    return values.method === 'CASH' && !values.receiptNumber.trim() ? 'receipt' : null
}

export function toPayment(values: PaymentValues): RecordVehiclePayment {
    return {
        method: values.method,
        amount: readAmount(values.amount) ?? 0,
        paidAt: values.paidAt,
        ...(values.method === 'CASH' ? { receiptNumber: values.receiptNumber.trim() } : {}),
        ...(values.method === 'OFFSET' ? { invoiceId: values.invoiceId } : {}),
        ...(values.note.trim() ? { note: values.note.trim() } : {}),
    }
}
