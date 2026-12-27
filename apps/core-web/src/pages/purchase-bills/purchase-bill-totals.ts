import type { PurchaseInvoice } from '@/api/types'
import { roundMoney } from '@/lib/money'

export interface PurchaseBillLineAmounts {
    net: number
    tax: number
    gross: number
}

export interface PurchaseBillTaxBucket {
    rate: number
    net: number
    tax: number
}

export interface PurchaseBillTotals {
    net: number
    tax: number
    gross: number
    /** AUT-3265: rounding to the document total, shown on its own and part of no VAT rate. */
    rounding: number
    buckets: PurchaseBillTaxBucket[]
}


/** `line_total` is gross (incl. VAT); net is quantity x unit price, VAT is the difference. */
export function purchaseBillLineAmounts(line: PurchaseInvoice['lines'][number]): PurchaseBillLineAmounts {
    const gross = roundMoney(parseFloat(line.line_total))
    const net = roundMoney(parseFloat(line.quantity) * parseFloat(line.unit_price))
    return { net, tax: roundMoney(gross - net), gross }
}

/** Net / VAT per rate / gross for the footer block, derived from the lines. */
export function purchaseBillTotals(invoice: Pick<PurchaseInvoice, 'lines' | 'total_amount'>): PurchaseBillTotals {
    const byRate = new Map<number, PurchaseBillTaxBucket>()
    const lines = invoice.lines ?? []
    for (const line of lines.filter((l) => !l.is_rounding)) {
        const { net, tax } = purchaseBillLineAmounts(line)
        const bucket = byRate.get(line.tax_rate) ?? { rate: line.tax_rate, net: 0, tax: 0 }
        bucket.net = roundMoney(bucket.net + net)
        bucket.tax = roundMoney(bucket.tax + tax)
        byRate.set(line.tax_rate, bucket)
    }
    const buckets = [...byRate.values()].sort((a, b) => b.rate - a.rate)
    const net = roundMoney(buckets.reduce((sum, b) => sum + b.net, 0))
    const gross = roundMoney(parseFloat(invoice.total_amount))
    const rounding = roundMoney(
        lines.filter((l) => l.is_rounding).reduce((sum, l) => sum + parseFloat(l.line_total), 0),
    )
    return { net, tax: roundMoney(gross - net - rounding), gross, rounding, buckets }
}
