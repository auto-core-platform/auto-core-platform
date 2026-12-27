import { useEffect, useState, type KeyboardEvent } from 'react'
import type { PurchaseBillFormModel } from '../form-model'

export const FREE_TEXT_OPTION = 'free-text-line'

/** Option values in display order: the free-text offer replaces parts only when nothing matched. */
export function getSuggestionOptions(form: PurchaseBillFormModel): string[] {
  if (form.freeTextCandidate) return [FREE_TEXT_OPTION]
  return [...form.filteredInventory, ...form.otherInventory].map((item) => item.id)
}

/** Suggestions only belong to the typed text once the debounce and the inventory request have settled. */
function isSearchSettled(form: PurchaseBillFormModel): boolean {
  return form.searchQuery.trim() === form.debouncedSearchQuery && !form.isInventoryFetching
}

/** Next option with wrap-around. */
export function stepOption(options: string[], current: string, step: 1 | -1): string {
  const index = options.indexOf(current)
  return options[(index + step + options.length) % options.length] ?? ''
}

/** Arrow keys move the highlighted suggestion, Enter takes it (first one by default). */
export function useSuggestionKeyboard(form: PurchaseBillFormModel, open: boolean, onStaged: () => void, onFreeLine?: () => void) {
  const options = open ? getSuggestionOptions(form) : []
  const optionsKey = options.join('|')
  const [active, setActive] = useState('')
  useEffect(() => setActive(''), [optionsKey])
  const current = options.includes(active) ? active : (options[0] ?? '')

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (options.length === 0) return
      event.preventDefault()
      setActive(stepOption(options, current, event.key === 'ArrowDown' ? 1 : -1))
      return
    }
    // Ctrl/Cmd+Enter belongs to the submit shortcut of the form (AUT-3261).
    if (event.key !== 'Enter' || event.ctrlKey || event.metaKey) return
    event.preventDefault()
    // A stale list would stage the article of an earlier search text.
    if (!isSearchSettled(form)) return
    if (current === FREE_TEXT_OPTION && form.freeTextCandidate) {
      form.addFreeTextLine(form.freeTextCandidate)
      onFreeLine?.()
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
