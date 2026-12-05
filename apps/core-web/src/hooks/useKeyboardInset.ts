import { useEffect } from 'react'

const PROPERTY = '--kb-inset'

/** Height in px that the on-screen keyboard covers of the layout viewport (iOS Safari does not resize it). */
export function computeKeyboardInset(layoutHeight: number, viewport: { height: number; offsetTop: number }): number {
  return Math.max(0, Math.round(layoutHeight - viewport.height - viewport.offsetTop))
}

/** Publishes the keyboard inset as `--kb-inset` on the root element while `active`, so pinned footers stay above it. */
export function useKeyboardInset(active: boolean) {
  useEffect(() => {
    const viewport = window.visualViewport
    if (!active || !viewport) return
    const root = document.documentElement
    const update = () => {
      root.style.setProperty(PROPERTY, `${computeKeyboardInset(window.innerHeight, viewport)}px`)
    }
    update()
    viewport.addEventListener('resize', update)
    viewport.addEventListener('scroll', update)
    return () => {
      viewport.removeEventListener('resize', update)
      viewport.removeEventListener('scroll', update)
      root.style.removeProperty(PROPERTY)
    }
  }, [active])
}
