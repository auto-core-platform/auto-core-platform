import { useRef, useState } from 'react'
import { useCustomerLaborRate } from '@/api/labor'
import type { LaborResolveContext, LaborResolvedHint } from './labor-resolution'
import { validateLineNumber, type LineNumberError } from './line-number-input'

export const NEW_PRICE_ERROR_ID = 'task-line-new-price-error'

interface StagedFreeText {
  type: string
  isFreeText?: boolean
  hint?: LaborResolvedHint | null
}

/**
 * AUT-4066: price of a free-text line in the quick entry; it takes the focus. A part or fee starts empty and
 * empty means 0. AUT-4461: labor starts with the rate of the customer's price group, else empty, and needs a rate.
 * The rate is loaded while the line is searched, so it is there when the field gets the focus.
 */
export function useFreeTextPrice(staged: StagedFreeText | null, context: LaborResolveContext | undefined, searchText: string) {
  const [typed, setTyped] = useState<string | null>(null)
  const [error, setError] = useState<LineNumberError | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const isLabor = !!staged?.isFreeText && staged.type === 'LABOR'
  const { data: rate } = useCustomerLaborRate(context?.customerId, context?.date, searchText.trim().length >= 2) ?? {}
  const defaultRate = isLabor ? (rate ?? null) : null
  const text = typed ?? (defaultRate === null ? '' : defaultRate.toFixed(2).replace('.', ','))

  function start(focus = true) {
    setTyped(null)
    setError(null)
    if (!focus) return
    requestAnimationFrame(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    })
  }

  /** The price to add the draft with, or null after showing the field error. */
  function resolve(draft: { isFreeText?: boolean; unitPrice: number }): number | null {
    if (!draft.isFreeText) return draft.unitPrice
    const result = validateLineNumber('price', text.trim() || '0')
    if (!result.ok) {
      setError(result.error)
      return null
    }
    return result.value
  }

  function change(value: string) {
    setTyped(value)
    setError(null)
  }

  const missingRate = isLabor && !text.trim()
  /** While the shown rate is the price group's, the line under the entry says so. */
  const hintDraft = typed === null && defaultRate !== null ? { hint: 'priceGroup' as const } : staged
  /** A free-text labor line takes its quantity in hours. */
  const qtyKeys = isLabor
    ? ({ aria: 'taskLineEditor.newHoursAria', placeholder: 'taskLineEditor.hoursPlaceholder' } as const)
    : ({ aria: 'taskLineEditor.newQtyAria', placeholder: 'taskLineEditor.qtyPlaceholder' } as const)

  return [{ text, error, isLabor, missingRate, hintDraft, qtyKeys, start, resolve, change }, inputRef] as const
}
