import { act, renderHook } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import type { FinanceSettings } from "@/api/types"
import { registerGermanUiForTests } from "@/test/german-ui"
import deSettings from "../../../../locales/de/settings.json"
import { previewCreditNoteNumber, useCreditNotePrefix } from "./settings-finance-credit-note-prefix"

registerGermanUiForTests()

const NEXT = { yearly: 34, withoutYear: 1 }
const NOW = new Date(2026, 5, 15)

const SETTINGS = {
  credit_note_prefix: "CN-{YYYY}-",
  next_credit_note_number: 34,
  next_credit_note_number_without_year: 1,
} as FinanceSettings

const apiError = (code: string) => ({ status: 409, data: { statusCode: 409, code, message: "x" } })

describe("previewCreditNoteNumber", () => {
  it("counts a prefix with {YYYY} on the year counter and one without on the other", () => {
    expect(previewCreditNoteNumber("GS-{YYYY}-", NEXT, NOW)).toBe("GS-2026-0034")
    expect(previewCreditNoteNumber("GS/", NEXT, NOW)).toBe("GS/0001")
  })

  it("shows nothing for an unusable prefix or unknown number", () => {
    expect(previewCreditNoteNumber("", NEXT, NOW)).toBeNull()
    expect(previewCreditNoteNumber("G S", NEXT, NOW)).toBeNull()
    expect(previewCreditNoteNumber("GS-", {}, NOW)).toBeNull()
  })
})

describe("useCreditNotePrefix", () => {
  it("sends the prefix only when it changed", () => {
    const { result } = renderHook(() => useCreditNotePrefix(SETTINGS))
    expect(result.current.payload).toEqual({})

    act(() => result.current.change("GS-{YYYY}-"))

    expect(result.current.payload).toEqual({ credit_note_prefix: "GS-{YYYY}-" })
  })

  it("blocks saving an empty prefix and says why", () => {
    const { result } = renderHook(() => useCreditNotePrefix(SETTINGS))
    act(() => result.current.change(" "))
    let invalid = false

    act(() => {
      invalid = result.current.checkBeforeSave()
    })

    expect(invalid).toBe(true)
    expect(result.current.error).toBe(deSettings.finance.invoicing.prefixEmpty)
  })

  it("is not available and never blocks without a legal entity", () => {
    const { result } = renderHook(() => useCreditNotePrefix({} as FinanceSettings))
    let invalid = true

    act(() => {
      invalid = result.current.checkBeforeSave()
    })

    expect(result.current.available).toBe(false)
    expect(invalid).toBe(false)
    expect(result.current.payload).toEqual({})
  })

  it("takes only its own API codes to the field", () => {
    const { result } = renderHook(() => useCreditNotePrefix(SETTINGS))
    let handled = [true, false]

    act(() => {
      handled = [
        result.current.showApiError(apiError("INVOICE_PREFIX_IN_USE")),
        result.current.showApiError(apiError("CREDIT_NOTE_PREFIX_IN_USE")),
      ]
    })

    expect(handled).toEqual([false, true])
    expect(result.current.error).not.toBeNull()
    expect(result.current.preview).toBeNull()
  })
})
