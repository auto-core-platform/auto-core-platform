import { useCallback, useState } from 'react'
import { EMPTY_STOCK_LEVEL, parseStockLevel, type StockLevelDraft, type StockLevelErrors } from './stock-level'

/** Minimum stock and refill quantity of the create dialog. */
export function useAddStockLevel() {
  const [draft, setDraft] = useState<StockLevelDraft>(EMPTY_STOCK_LEVEL)
  const [errors, setErrors] = useState<StockLevelErrors>({})
  /** Takes over the values of a refused create. */
  const restore = useCallback((payload: { min_stock?: number; refill_to?: number }) => {
    setDraft({ minStock: String(payload.min_stock ?? ''), refillTo: String(payload.refill_to ?? '') })
    setErrors({})
  }, [])
  return {
    draft,
    errors,
    restore,
    set: (field: keyof StockLevelDraft, value: string) => setDraft((previous) => ({ ...previous, [field]: value })),
    reset: () => {
      setDraft(EMPTY_STOCK_LEVEL)
      setErrors({})
    },
    /** The request fields (only the entered ones), or null while a value is wrong. */
    submit: (unit: string): { min_stock?: number; refill_to?: number } | null => {
      const parsed = parseStockLevel(draft, unit)
      setErrors(parsed.errors)
      if (!parsed.valid) return null
      const { min_stock: min, refill_to: refill } = parsed.values
      return { ...(min === null ? {} : { min_stock: min }), ...(refill === null ? {} : { refill_to: refill }) }
    },
  }
}
