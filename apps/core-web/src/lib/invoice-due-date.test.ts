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
  const today = new Date(2026, 11, 14)
  it("sends the due day only when set by hand and not before today", () => {
    expect(dueDatePayload(true, new Date(2026, 11, 20), today)).toEqual({ dueDate: "2026-12-20" })
    expect(dueDatePayload(false, new Date(2026, 11, 20), today)).toEqual({})
    expect(dueDatePayload(true, new Date(2026, 11, 1), today)).toEqual({})
  })

  it("sends null for a cleared hand-set date, nothing for one never set", () => {
    expect(dueDatePayload(true, null, today)).toEqual({ dueDate: null })
    expect(dueDatePayload(false, null, today)).toEqual({})
  })
})
