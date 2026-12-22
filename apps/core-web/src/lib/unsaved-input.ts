/**
 * AUT-3221: whether the page holds input the user typed or picked, so a reload forced from outside asks first. A field
 * counts while it is still on the page.
 */
const edited = new Set<Element>()

/** A field of a form or dialog, or free text anywhere. List search and filter boxes outside a form do not count. */
function holdsInput(element: Element): boolean {
  if (element.matches('[type="search"], [role="searchbox"], [role="combobox"]')) return false
  return element.matches('textarea, [contenteditable="true"]') || element.closest('form, [role="dialog"]') !== null
}

function remember(event: Event): void {
  const { target } = event
  if (target instanceof Element && holdsInput(target)) edited.add(target)
}

if (typeof document !== 'undefined') {
  document.addEventListener('input', remember, true)
  document.addEventListener('change', remember, true)
}

export function hasUnsavedInput(): boolean {
  for (const element of edited) if (!element.isConnected) edited.delete(element)
  return edited.size > 0
}
