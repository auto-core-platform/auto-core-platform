import { describe, expect, it } from "vitest"

import { dueBeforeInvoiceDate, dueDatePayload } from "./invoice-due-date"

describe("dueBeforeInvoiceDate", () => {
  it("flags only a due day before the invoice day", () => {
    const day = new Date(2026, 11, 14, 9)
    expect(dueBeforeInvoiceDate(day, new Date(2026, 11, 1))).toBe(true)
    expect(dueBeforeInvoiceDate(day, new Date(2026, 11, 14, 1))).toBe(false)
    expect(dueBeforeInvoiceDate(day, new Date(2026, 11, 28))).toBe(false)
    expect(dueBeforeInvoiceDate(null, new Date(2026, 11, 1))).toBe(false)
    expect(dueBeforeInvoiceDate(day, null)).toBe(false)
  })
})

describe("dueDatePayload", () => {
  const date = new Date(2026, 11, 14)
  it("sends the due day only when set by hand and not before the invoice day", () => {
    expect(dueDatePayload(true, date, new Date(2026, 11, 20))).toEqual({ dueDate: "2026-12-20" })
    expect(dueDatePayload(false, date, new Date(2026, 11, 20))).toEqual({})
    expect(dueDatePayload(true, date, new Date(2026, 11, 1))).toEqual({})
    expect(dueDatePayload(true, date, null)).toEqual({})
  })
})
