import { describe, expect, it } from "vitest"

import type { InvoiceEditorItem } from "@/hooks/useInvoiceEditor"
import { deSales } from "@/test/de-sales"
import { invoiceFinalizeBlockReason } from "./invoice-draft-finalize-block"

const reasons = deSales.invoices.draft.blockReason
// Interpolates {{position}} like i18next would, so the test checks the German copy and the position.
const t = ((key: string, options?: { position?: number }) => {
  const text = key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], deSales) as string
  return text.replace("{{position}}", String(options?.position))
}) as never

const line = (overrides: Partial<InvoiceEditorItem> = {}): InvoiceEditorItem => ({
  tempId: "l",
  description: "Bremsbeläge",
  quantity: 1,
  unit_price: 50,
  tax_rate: 20,
  ...overrides,
})

// Relative to the clock: the due date is compared with today.
const day = new Date()
const yesterday = new Date(day.getTime() - 24 * 60 * 60 * 1000)
const valid: Parameters<typeof invoiceFinalizeBlockReason>[0] = {
  customer: { id: "c" },
  dueDate: day,
  supplyDate: day,
  supplyDateTo: null,
  items: [line()],
  allowedTaxRates: [20, 13, 10, 0],
  globalDiscount: null,
  discountBase: 100,
}
const reason = (overrides: Partial<typeof valid>) => invoiceFinalizeBlockReason({ ...valid, ...overrides }, t)

describe("invoiceFinalizeBlockReason", () => {
  it("names a line discount or an invoice discount that is too high", () => {
    expect(reason({ items: [line({ line_discount_type: "PERCENTAGE", line_discount_value: 101 })] })).toBe("Rabatt in Position 1 zu hoch oder ungültig")
    expect(reason({ globalDiscount: { type: "FLAT_AMOUNT", value: 100.01 } })).toBe("Rabatt auf die Rechnung zu hoch oder ungültig")
  })

  it("is null for a valid draft", () => {
    expect(reason({})).toBeNull()
  })

  it("names the position of the first invalid line", () => {
    expect(reason({ items: [line(), line({ quantity: 0 })] })).toBe(reasons.quantity.replace("{{position}}", "2"))
    expect(reason({ items: [line({ description: "   " })] })).toBe(reasons.description.replace("{{position}}", "1"))
    expect(reason({ items: [line({ tax_rate: 33 })] })).toBe(reasons.taxRate.replace("{{position}}", "1"))
  })

  it("names a line with an unreadable price", () => {
    expect(reason({ items: [line({ unit_price: Number.NaN })] })).toBe(reasons.price.replace("{{position}}", "1"))
  })

  it("names the missing customer, lines, dates, a negative total and a reversed supply period", () => {
    expect(reason({ customer: null })).toBe(reasons.customer)
    expect(reason({ items: [] })).toBe(reasons.noLines)
    expect(reason({ items: [line({ unit_price: -50 })] })).toBe(reasons.totalNegative)
    expect(reason({ dueDate: null })).toBeNull()
    expect(reason({ dueDate: yesterday })).toBe(reasons.dueBeforeDate)
    expect(reason({ supplyDateTo: yesterday })).toBe(reasons.supplyRange)
  })

  it("WHEN a date field holds a text that is no date THEN that comes before every other reason", () => {
    expect(reason({ hasInvalidDate: true, customer: null })).toBe(reasons.invalidDate)
  })

  it("WHEN the lines cancel each other out THEN nothing blocks; one cent less is below zero", () => {
    const lines = (middle: number) => [line({ unit_price: 276.78 }), line({ unit_price: middle }), line({ unit_price: -296.86 })]
    expect(reason({ items: lines(20.08) })).toBeNull()
    expect(reason({ items: lines(20.07) })).toBe(reasons.totalNegative)
  })

  it("AUT-3328: blocks an impossible year in any date field", () => {
    const impossible = new Date(2126, 11, 1)
    for (const field of ["dueDate", "supplyDate", "supplyDateTo"] as const) {
      expect(reason({ [field]: impossible })).toBe(reasons.dateRange)
    }
  })

  it("keeps every reason within one short line", () => {
    for (const text of Object.values(reasons)) expect(text.replace("{{position}}", "12").length).toBeLessThanOrEqual(60)
  })
})
