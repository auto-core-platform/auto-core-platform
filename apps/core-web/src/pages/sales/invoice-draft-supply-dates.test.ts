import { describe, expect, it } from "vitest"

import { draftSupplyDates, supplyDatePayload, supplyDateRangeError } from "./invoice-draft-supply-dates"

describe("draftSupplyDates", () => {
  it("uses the stored period", () => {
    const result = draftSupplyDates({
      date: "2026-09-21T00:00:00.000Z",
      supply_date_from: "2026-08-28T00:00:00.000Z",
      supply_date_to: "2026-09-02T00:00:00.000Z",
    })
    expect(result.supplyDate).toEqual(new Date(2026, 7, 28))
    expect(result.supplyDateTo).toEqual(new Date(2026, 8, 2))
  })

  it.each([
    ["winter CET, 00:30 Vienna", "2026-12-31T23:30:00.000Z", new Date(2027, 0, 1)],
    ["summer CEST, 00:30 Vienna", "2026-09-21T22:30:00.000Z", new Date(2026, 8, 22)],
  ])("falls back to the Vienna day of the invoice timestamp (%s)", (_label, date, expected) => {
    expect(draftSupplyDates({ date, supply_date_from: null, supply_date_to: null }).supplyDate).toEqual(expected)
  })

  it("falls back to the invoice date and drops an end equal to the start", () => {
    const result = draftSupplyDates({
      date: "2026-09-21T00:00:00.000Z",
      supply_date_from: null,
      supply_date_to: null,
    })
    expect(result).toEqual({ supplyDate: new Date(2026, 8, 21), supplyDateTo: null })
    expect(
      draftSupplyDates({ date: "2026-09-21", supply_date_from: "2026-09-03", supply_date_to: "2026-09-03" }).supplyDateTo,
    ).toBeNull()
  })
})

describe("supplyDatePayload", () => {
  it("formats the days and never sends an end without a start", () => {
    expect(supplyDatePayload(new Date(2026, 8, 3), new Date(2026, 8, 9))).toEqual({
      supplyDateFrom: "2026-09-03",
      supplyDateTo: "2026-09-09",
    })
    expect(supplyDatePayload(null, new Date(2026, 8, 9))).toEqual({ supplyDateFrom: null, supplyDateTo: null })
  })

  it("sends no supply dates for an end before the start", () => {
    expect(supplyDatePayload(new Date(2026, 10, 3), new Date(2026, 10, 1))).toEqual({})
  })
})

describe("supplyDateRangeError", () => {
  it("flags only an end before the start", () => {
    expect(supplyDateRangeError(new Date(2026, 8, 3), new Date(2026, 8, 2))).toBe("range")
    expect(supplyDateRangeError(new Date(2026, 8, 3), new Date(2026, 8, 3))).toBeNull()
    expect(supplyDateRangeError(null, new Date(2026, 8, 3))).toBeNull()
  })
})

describe('supplyDatePayload with an impossible year (AUT-3328)', () => {
  it('sends nothing', () => {
    expect(supplyDatePayload(new Date(2126, 11, 1), null)).toEqual({})
  })
})
