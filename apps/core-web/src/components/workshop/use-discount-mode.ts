import { useState } from 'react'
import type { DiscountMode } from './line-discount'

/** The kind the field shows: the one picked in the select, until the stored discount changes. */
export function useDiscountMode(stored: DiscountMode, saved: string) {
  const [chosen, setChosen] = useState<DiscountMode | null>(null)
  const [seen, setSeen] = useState(saved)
  if (seen !== saved) {
    setSeen(saved)
    setChosen(null)
  }
  return [chosen ?? stored, setChosen] as const
}
