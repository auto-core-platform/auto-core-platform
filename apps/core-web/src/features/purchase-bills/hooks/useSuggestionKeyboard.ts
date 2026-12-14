import { useEffect, useState, type KeyboardEvent } from 'react'
import type { PurchaseBillFormModel } from '../form-model'

export const FREE_TEXT_OPTION = 'free-text-line'

/** Option values in display order: the free-text offer replaces parts only when nothing matched. */
export function getSuggestionOptions(form: PurchaseBillFormModel): string[] {
  if (form.freeTextCandidate) return [FREE_TEXT_OPTION]
  return [...form.filteredInventory, ...form.otherInventory].map((item) => item.id)
}

/** Arrow keys move the highlighted suggestion, Enter takes it (first one by default). */
export function useSuggestionKeyboard(form: PurchaseBillFormModel, open: boolean, onStaged: () => void) {
  const options = open ? getSuggestionOptions(form) : []
  const optionsKey = options.join('|')
  const [active, setActive] = useState('')
  useEffect(() => setActive(''), [optionsKey])
  const current = options.includes(active) ? active : (options[0] ?? '')

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (options.length === 0) return
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      const index = options.indexOf(current)
      setActive(options[(index + step + options.length) % options.length])
      return
    }
    if (event.key !== 'Enter') return
    event.preventDefault()
    if (current === FREE_TEXT_OPTION && form.freeTextCandidate) {
      form.addFreeTextLine(form.freeTextCandidate)
      return
    }
    const item = [...form.filteredInventory, ...form.otherInventory].find((part) => part.id === current)
    if (item) {
      form.stagePart(item)
      onStaged()
    }
  }

  return { active: current, setActive, onKeyDown }
}
