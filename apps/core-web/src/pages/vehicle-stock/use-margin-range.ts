import { useEffect, useState } from 'react'

export type MarginRangeError = 'rangeEmpty' | 'rangeFromAfterTo'
export type MarginRangeErrors = { from?: MarginRangeError; to?: MarginRangeError }

/** Field errors of a Von/Bis pair (ISO dates, empty string = no date); an empty object means the range may be queried. */
export function validateMarginRange(from: string, to: string): MarginRangeErrors {
  if (!from || !to) return { ...(from ? {} : { from: 'rangeEmpty' }), ...(to ? {} : { to: 'rangeEmpty' }) }
  return from > to ? { from: 'rangeFromAfterTo' } : {}
}

/**
 * Draft Von/Bis of the margin report. Only a complete, ordered range is written to the URL, so a typed
 * intermediate or invalid value never triggers a request (and the last valid range stays in the URL).
 */
export function useMarginRange(urlFrom: string, urlTo: string, commit: (patch: { from: string; to: string; page: number }) => void) {
  const [draft, setDraft] = useState({ from: urlFrom, to: urlTo })
  useEffect(() => setDraft({ from: urlFrom, to: urlTo }), [urlFrom, urlTo])
  const errors = validateMarginRange(draft.from, draft.to)
  const change = (key: 'from' | 'to', value: string) => {
    const next = { ...draft, [key]: value }
    setDraft(next)
    if (Object.keys(validateMarginRange(next.from, next.to)).length === 0) commit({ ...next, page: 1 })
  }
  return { draft, errors, invalid: Object.keys(errors).length > 0, change }
}
