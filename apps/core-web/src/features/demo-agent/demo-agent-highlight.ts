import { driver, type Driver } from 'driver.js'
import 'driver.js/dist/driver.css'

export const TOUR_ELEMENT_WAIT_MS = 3500

function tourSelector(tourId: string): string {
  return `[data-tour="${CSS.escape(tourId)}"]`
}

/** Resolves with the `[data-tour]` element once it is in the DOM, or null after the timeout. */
export function waitForTourElement(tourId: string, timeoutMs = TOUR_ELEMENT_WAIT_MS): Promise<Element | null> {
  const selector = tourSelector(tourId)
  const existing = document.querySelector(selector)
  if (existing) return Promise.resolve(existing)

  return new Promise((resolve) => {
    const observer = new MutationObserver(() => {
      const element = document.querySelector(selector)
      if (element) finish(element)
    })
    const timer = window.setTimeout(() => finish(null), timeoutMs)

    function finish(element: Element | null) {
      observer.disconnect()
      window.clearTimeout(timer)
      resolve(element)
    }

    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-tour'],
    })
  })
}

/** All `data-tour` values currently in the DOM, without duplicates. */
export function collectVisibleTourIds(): string[] {
  const ids = Array.from(document.querySelectorAll('[data-tour]'), (element) => element.getAttribute('data-tour'))
  return Array.from(new Set(ids.filter((id): id is string => Boolean(id))))
}

export type TourHighlighter = {
  /** Without a popover only the spotlight is shown (used to mark the agent's click target). */
  highlight: (element: Element, popover?: { title: string; description: string }) => void
  clear: () => void
}

/** Holds at most one driver.js highlight at a time. */
export function createTourHighlighter(): TourHighlighter {
  let active: Driver | null = null

  const clear = () => {
    const current = active
    active = null
    current?.destroy()
  }

  return {
    highlight(element, popover) {
      clear()
      const instance = driver({
        allowClose: true,
        showProgress: false,
        overlayOpacity: 0.45,
        onDestroyed: () => {
          if (active === instance) active = null
        },
      })
      active = instance
      instance.highlight({ element, popover })
    },
    clear,
  }
}
