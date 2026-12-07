import { useEffect, useState } from 'react'

/**
 * Collects printable keys typed while the palette is open but its input does not exist yet
 * (chunk or locale bundle loading). Keys typed into a real field are left alone.
 */
export function useGlobalSearchTypeAhead(open: boolean) {
  const [buffer, setBuffer] = useState('')

  useEffect(() => {
    if (!open) {
      setBuffer('')
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      const { key, target } = event
      const typing = target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA)$/.test(target.tagName))
      if (typing || event.ctrlKey || event.metaKey || event.altKey) return
      if (key.length === 1 || key === 'Backspace') {
        event.preventDefault()
        setBuffer((text) => (key === 'Backspace' ? text.slice(0, -1) : text + key))
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open])

  return buffer
}
