import { useRef, useState } from 'react'
import { validateLineNumber, type LineNumberError } from './line-number-input'

export const NEW_PRICE_ERROR_ID = 'task-line-new-price-error'

/** AUT-4066: price of a free-text line in the quick entry. It starts empty and takes the focus; empty means 0. */
export function useFreeTextPrice() {
  const [text, setText] = useState('')
  const [error, setError] = useState<LineNumberError | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)

  /** A rate the draft already brings stays prefilled and selected. */
  function start(rate: number) {
    setText(rate > 0 ? rate.toFixed(2).replace('.', ',') : '')
    setError(null)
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
    setText(value)
    setError(null)
  }

  return [{ text, error, start, resolve, change }, inputRef] as const
}
