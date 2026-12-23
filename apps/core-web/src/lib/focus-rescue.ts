import * as React from 'react'

const MAIN_ID = 'main-content'
const RETRIES = 12
const RETRY_MS = 100
const FOCUSABLE =
  'button:not([disabled]), a[href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
/** Overlays hand focus back through their own close handling (AUT-2614), so they are left alone. */
const OVERLAY = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]'

const FIELD_LEFT_EVENT = 'focus-rescue:field-left'

/**
 * Leaves a field on purpose (Enter ends the entry). The save that follows may replace the field; without this the rescue
 * would focus the new one, and a phone would open its keyboard again.
 */
export function leaveField(field: HTMLElement) {
  field.blur()
  document.dispatchEvent(new Event(FIELD_LEFT_EVENT))
}

type Tracked = { node: Element; ancestors: Element[]; path: string }

function isVisible(el: HTMLElement): boolean {
  return el.getClientRects().length > 0
}

function firstFocusable(root: Element): HTMLElement | null {
  for (const el of root.querySelectorAll<HTMLElement>(FOCUSABLE)) {
    if (isVisible(el)) return el
  }
  return null
}

function main(): HTMLElement | null {
  return document.getElementById(MAIN_ID)
}

/** Returns false while an overlay is open: the caller keeps the target and tries again once it closed. */
function rescue(tracked: Tracked): boolean {
  if (tracked.node.isConnected) return true
  const active = document.activeElement
  if (active && active !== document.body) return !active.closest(OVERLAY)
  if (document.querySelector('[aria-modal="true"], [data-state="open"][role="dialog"], [data-state="open"][role="alertdialog"]')) return false
  const mainEl = main()
  if (window.location.pathname !== tracked.path) {
    mainEl?.focus({ preventScroll: true })
    return true
  }
  const parent = tracked.ancestors.find((a) => a.isConnected)
  if (parent && mainEl?.contains(parent) && parent !== mainEl) {
    const next = firstFocusable(parent)
    if (next) {
      next.focus({ preventScroll: true })
      return true
    }
  }
  mainEl?.focus({ preventScroll: true })
  return true
}

/**
 * Safety net: when the focused element leaves the page content (a button replaced by its
 * follow-up, an editor closed, a route change) and focus would fall to `<body>`, move it to the
 * first control in the nearest surviving container, or to `#main-content` (AUT-2614 R25/R26).
 */
export function installFocusRescue(): () => void {
  let tracked: Tracked | null = null
  let scheduled = false
  let retryTimer: ReturnType<typeof setTimeout> | undefined

  const onFocusIn = (event: FocusEvent) => {
    const target = event.target
    if (!(target instanceof Element) || target === document.body || target.id === MAIN_ID) {
      tracked = null
      return
    }
    const mainEl = main()
    // Focus moving into an overlay keeps the page control it came from: a create may navigate away behind it.
    if (target.closest(OVERLAY)) return
    if (!mainEl || !mainEl.contains(target)) {
      tracked = null
      return
    }
    const ancestors: Element[] = []
    for (let el = target.parentElement; el && el !== mainEl; el = el.parentElement) ancestors.push(el)
    ancestors.push(mainEl)
    tracked = { node: target, ancestors, path: window.location.pathname }
  }

  const onFieldLeft = () => {
    tracked = null
  }

  // Radix hands focus back in a timeout of its own and menus animate out: try again for a moment
  // instead of trusting a single look.
  const check = (attempt = 0) => {
    scheduled = false
    const current = tracked
    if (!current || current.node.isConnected) return
    const settled = rescue(current) && (document.activeElement ?? document.body) !== document.body
    if (settled) {
      // The rescue focus fires `focusin`, which already tracks the new control: only drop the old target.
      if (tracked === current) tracked = null
      return
    }
    if (attempt < RETRIES) {
      scheduled = true
      retryTimer = setTimeout(() => check(attempt + 1), RETRY_MS)
    }
  }

  const observer = new MutationObserver(() => {
    if (!tracked || tracked.node.isConnected || scheduled) return
    scheduled = true
    // Let React finish rendering the follow-up control before looking for it.
    requestAnimationFrame(() => setTimeout(() => check(), 0))
  })

  document.addEventListener('focusin', onFocusIn)
  document.addEventListener(FIELD_LEFT_EVENT, onFieldLeft)
  observer.observe(document.body, { childList: true, subtree: true })
  return () => {
    document.removeEventListener('focusin', onFocusIn)
    document.removeEventListener(FIELD_LEFT_EVENT, onFieldLeft)
    clearTimeout(retryTimer)
    observer.disconnect()
  }
}

export function useFocusRescue() {
  React.useEffect(() => installFocusRescue(), [])
}
