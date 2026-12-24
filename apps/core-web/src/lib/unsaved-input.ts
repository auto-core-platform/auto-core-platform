/**
 * AUT-3221: whether the page holds input that is not saved, so a reload forced from outside asks first. Two sources:
 * the leave guards of pages that track their own state, and the fields the user typed or picked in that are still on
 * the page.
 */
const edited = new Set<Element>()
const guards = new Set<() => boolean>()

/**
 * Search and filter boxes only change what is shown; mark those without a matching type or role `data-list-filter`.
 * A `role="combobox"` alone says nothing: some hold the text that gets saved.
 */
const FILTER_FIELDS = '[type="search"], [role="searchbox"], [role="search"], [data-list-filter]'

function remember(event: Event): void {
  const { target } = event
  if (target instanceof Element && !target.closest(FILTER_FIELDS)) edited.add(target)
}

if (typeof document !== 'undefined') {
  document.addEventListener('input', remember, true)
  document.addEventListener('change', remember, true)
}

/** For a page's unsaved-changes guard: it knows about input that no field on screen shows. Returns the release. */
export function registerUnsavedGuard(hasUnsaved: () => boolean): () => void {
  guards.add(hasUnsaved)
  return () => {
    guards.delete(hasUnsaved)
  }
}

export function hasUnsavedInput(): boolean {
  for (const hasUnsaved of guards) if (hasUnsaved()) return true
  for (const element of edited) if (!element.isConnected) edited.delete(element)
  return edited.size > 0
}
