import type { PurchaseInvoice } from '@/api/types'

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
    buckets: PurchaseBillTaxBucket[]
}

const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100

/** `line_total` is gross (incl. VAT); net is quantity x unit price, VAT is the difference. */
export function purchaseBillLineAmounts(line: PurchaseInvoice['lines'][number]): PurchaseBillLineAmounts {
    const gross = round2(parseFloat(line.line_total))
    const net = round2(parseFloat(line.quantity) * parseFloat(line.unit_price))
    return { net, tax: round2(gross - net), gross }
}

/** Net / VAT per rate / gross for the footer block, derived from the lines. */
export function purchaseBillTotals(invoice: Pick<PurchaseInvoice, 'lines' | 'total_amount'>): PurchaseBillTotals {
    const byRate = new Map<number, PurchaseBillTaxBucket>()
    for (const line of invoice.lines ?? []) {
        const { net, tax } = purchaseBillLineAmounts(line)
        const bucket = byRate.get(line.tax_rate) ?? { rate: line.tax_rate, net: 0, tax: 0 }
        bucket.net = round2(bucket.net + net)
        bucket.tax = round2(bucket.tax + tax)
        byRate.set(line.tax_rate, bucket)
    }
    const buckets = [...byRate.values()].sort((a, b) => b.rate - a.rate)
    const net = round2(buckets.reduce((sum, b) => sum + b.net, 0))
    const gross = round2(parseFloat(invoice.total_amount))
    return { net, tax: round2(gross - net), gross, buckets }
}
