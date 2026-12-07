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
      const field = e.target instanceof Element && e.target.closest('input,textarea,[contenteditable]')
      if (field || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.key.length > 1) return
      e.preventDefault()
      setBuffer((text) => text + e.key)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open, consumed])

  return [buffer, consume] as const
}
