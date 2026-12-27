import { useEffect, useState } from 'react'

const ANCHOR_SELECTOR = '[data-task-bar-anchor]'
/** Focusing one of these opens the on-screen keyboard (or a picker): the bar makes room. */
const TEXT_ENTRY_SELECTOR =
  'textarea, select, [contenteditable="true"], input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="file"])'

const heightOf = (selector: string) => Math.round(document.querySelector(selector)?.getBoundingClientRect().height ?? 0)

/** True while any anchor (header actions, plate) is not fully visible between the shell header and the bottom nav. */
function useAnchorOutOfView(layoutKey: string) {
  const [outOfView, setOutOfView] = useState(false)

  useEffect(() => {
    const anchors = document.querySelectorAll(ANCHOR_SELECTOR)
    if (anchors.length === 0 || typeof IntersectionObserver === 'undefined') return undefined
    const hidden = new Set<Element>()
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.intersectionRatio < 0.99) hidden.add(entry.target)
          else hidden.delete(entry.target)
        }
        setOutOfView(hidden.size > 0)
      },
      { rootMargin: `-${heightOf('header')}px 0px -${heightOf('[data-phone-nav]')}px 0px`, threshold: [0, 0.99] },
    )
    anchors.forEach((anchor) => observer.observe(anchor))
    return () => observer.disconnect()
  }, [layoutKey])

  return outOfView
}

function useTextEntryFocused() {
  const [focused, setFocused] = useState(false)

  useEffect(() => {
    let pressed = false
    const update = () => setFocused(Boolean(document.activeElement?.matches(TEXT_ENTRY_SELECTOR)))
    // focusout fires before the next element has focus. A bar that returns mid-press would take over the
    // release and swallow the tap on the control under it, so it waits for the press to end.
    const later = () => {
      window.setTimeout(() => {
        if (!pressed) update()
      }, 0)
    }
    const press = () => {
      pressed = true
    }
    const release = () => {
      pressed = false
      later()
    }
    const listeners = [
      ['focusin', update],
      ['focusout', later],
      ['pointerdown', press],
      ['pointerup', release],
      ['pointercancel', release],
    ] as const
    listeners.forEach(([type, listener]) => document.addEventListener(type, listener, true))
    return () => listeners.forEach(([type, listener]) => document.removeEventListener(type, listener, true))
  }, [])

  return focused
}

/** `layoutKey` changes when anchors appear or disappear. */
export function useTaskBarVisible(layoutKey: string) {
  const outOfView = useAnchorOutOfView(layoutKey)
  const typing = useTextEntryFocused()
  return outOfView && !typing
}
