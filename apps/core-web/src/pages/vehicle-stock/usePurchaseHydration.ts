import { useCallback, useEffect, useRef } from 'react'

/**
 * Fills the purchase form from the stored purchase without overwriting input: once a draft's form differs from what was
 * filled in (or the page created the draft itself), later server answers leave it alone. A booked purchase is read-only,
 * so there the server always wins.
 */
export function usePurchaseHydration<P extends { id: string; status: string }, F>(
  existing: P | undefined,
  form: F,
  /** Puts the stored purchase into the form and returns the form it set. */
  hydrate: (purchase: P) => F,
) {
  const applied = useRef<P | null>(null)
  const filled = useRef<{ id: string; form: F | null } | null>(null)

  useEffect(() => {
    if (!existing || applied.current === existing) return
    applied.current = existing
    const last = filled.current
    if (last?.id === existing.id && existing.status === 'DRAFT' && last.form !== form) return
    filled.current = { id: existing.id, form: hydrate(existing) }
  }, [existing, form, hydrate])

  /** The page just created this purchase from the form, so the form is already ahead of the server. */
  return useCallback((createdId: string) => {
    filled.current = { id: createdId, form: null }
  }, [])
}
