import { useLayoutEffect, useRef } from 'react'

const CSS_VAR = '--sticky-bottom-chrome-h'
/** The real height without the floor, for what sticks directly on top of the bar. */
const EXACT_CSS_VAR = '--sticky-bottom-chrome-exact-h'
/** Matches index.css floor until ResizeObserver reports a taller collapsed footer (AUT-919, AUT-948). */
const STICKY_CHROME_FLOOR_PX = 112

function setStickyBottomChromeHeight(root: HTMLElement, heightPx: number) {
  root.style.setProperty(CSS_VAR, `${heightPx}px`)
}

function clearStickyBottomChromeHeight(root: HTMLElement) {
  root.style.removeProperty(CSS_VAR)
  root.style.removeProperty(EXACT_CSS_VAR)
}

/** Publishes sticky checkout/totals chrome height for toast and action-bar offsets. */
export function useStickyBottomChromeHeight<T extends HTMLElement>() {
  const ref = useRef<T>(null)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return

    const root = document.documentElement

    const update = () => {
      if (!el.isConnected) {
        return
      }
      const measured = Math.max(el.offsetHeight, el.getBoundingClientRect().height)
      root.style.setProperty(EXACT_CSS_VAR, `${measured}px`)
      setStickyBottomChromeHeight(
        root,
        Math.max(measured, STICKY_CHROME_FLOOR_PX),
      )
    }

    let rafId = 0
    update()
    rafId = requestAnimationFrame(() => {
      rafId = 0
      update()
    })
    const resizeObserver = new ResizeObserver(update)
    resizeObserver.observe(el)
    window.addEventListener('resize', update)

    return () => {
      if (rafId) {
        cancelAnimationFrame(rafId)
      }
      resizeObserver.disconnect()
      window.removeEventListener('resize', update)
      clearStickyBottomChromeHeight(root)
    }
  }, [])

  return ref
}
