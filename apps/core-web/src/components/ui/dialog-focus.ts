const dialogEditableFieldSelector = [
  'input:not([type=hidden]):not([type=button]):not([type=submit]):not([type=reset]):not([type=checkbox]):not([type=radio]):not([disabled]):not([readonly])',
  'textarea:not([disabled]):not([readonly])',
  // Radix Select renders an aria-hidden native select for form integration.
  'select:not([disabled]):not([aria-hidden=true])',
  '[contenteditable=true]:not([disabled])',
].join(',')

const dialogSelectTriggerSelector = '[role=combobox]:not([disabled])'

/**
 * Radix focuses the first tabbable descendant on open, so a close button rendered first swallows the
 * first keystrokes. A dialog can opt out of the editable-field search with `data-dialog-autofocus`.
 * With `includeSelectTriggers`, select triggers count as fields too, so the first field in DOM order wins.
 */
export function findDialogFocusTarget(
  content: HTMLElement,
  options: { includeSelectTriggers?: boolean } = {},
): HTMLElement | null {
  return (
    content.querySelector<HTMLElement>('[data-dialog-autofocus]') ??
    content.querySelector<HTMLElement>(
      options.includeSelectTriggers ? `${dialogEditableFieldSelector},${dialogSelectTriggerSelector}` : dialogEditableFieldSelector,
    )
  )
}

/** Moves focus to the target and reports whether it landed, so Radix still handles a hidden first field. */
export function focusDialogTarget(target: HTMLElement): boolean {
  target.focus()
  return document.activeElement === target
}
