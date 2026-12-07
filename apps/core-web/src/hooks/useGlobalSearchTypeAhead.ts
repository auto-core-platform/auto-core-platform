import { useEffect, useRef, useState } from 'react'

function isEditableTarget(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
  )
}

/** Warms the lazy search chunk once the browser is idle, so the first Ctrl+K rarely waits. */
export function useGlobalSearchPreload(load: () => Promise<unknown>) {
  useEffect(() => {
    const run = () => void load().catch(() => undefined)
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(run)
      return () => window.cancelIdleCallback(id)
    }
    const id = window.setTimeout(run, 200)
    return () => window.clearTimeout(id)
  }, [load])
}

/**
 * Collects printable keys typed while the palette is open but its input does not exist yet
 * (chunk or locale bundle loading). Keys typed into a real field are left alone.
 */
export function useGlobalSearchTypeAhead(open: boolean) {
  const [buffer, setBuffer] = useState('')
  const bufferRef = useRef('')

  useEffect(() => {
    if (!open) {
      bufferRef.current = ''
      setBuffer('')
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return
      if (isEditableTarget(event.target)) return
      if (event.key.length === 1) {
        event.preventDefault()
        bufferRef.current += event.key
      } else if (event.key === 'Backspace') {
        event.preventDefault()
        bufferRef.current = bufferRef.current.slice(0, -1)
      } else {
        return
      }
      setBuffer(bufferRef.current)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open])

  return buffer
}
