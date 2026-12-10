import { useState } from 'react'

/** Returns `value` when present, else the last value seen for `key` (e.g. data that is missing while a query reloads or errors). */
export function useLastKnownByKey<T>(key: string, value: T | undefined): T | undefined {
  const [known, setKnown] = useState<Record<string, T>>({})
  if (key && value !== undefined && known[key] !== value) {
    setKnown((current) => ({ ...current, [key]: value }))
  }
  return value ?? known[key]
}
