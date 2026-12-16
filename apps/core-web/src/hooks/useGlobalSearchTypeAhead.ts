import { useCallback, useEffect, useState } from 'react'

/**
 * Collects printable keys typed while the palette is open but its input does not exist yet
 * (chunk or locale bundle loading). `consume` runs once the palette input has mounted with the
 * text: it clears the buffer and detaches the listener, so no later key is touched.
 */
export function useGlobalSearchTypeAhead(open: boolean) {
  const [buffer, setBuffer] = useState('')
  const [consumed, setConsumed] = useState(false)
  const consume = useCallback(() => {
    setBuffer('')
    setConsumed(true)
  }, [])

  useEffect(() => {
    if (!open) {
      setBuffer('')
      setConsumed(false)
      return
    }
    if (consumed) return
    const onKeyDown = (e: KeyboardEvent) => {
      // AUT-2652: only fields inside a dialog (the palette) are exempt; a page field that still holds focus
      // (e.g. the intake search) must not swallow the keys typed right after Ctrl+K.
      const field =
        e.target instanceof Element &&
        e.target.closest('input,textarea,[contenteditable]') &&
        e.target.closest('[role=dialog],[cmdk-root]')
      if (field || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.key.length > 1) return
      e.preventDefault()
      setBuffer((text) => text + e.key)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open, consumed])

  return [buffer, consume] as const
}
