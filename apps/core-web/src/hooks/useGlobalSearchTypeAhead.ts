import { useEffect, useState } from 'react'

/**
 * Collects printable keys typed while the palette is open but its input does not exist yet
 * (chunk or locale bundle loading). Keys typed into a real field are left alone.
 */
export function useGlobalSearchTypeAhead(open: boolean) {
  const [buffer, setBuffer] = useState('')

  useEffect(() => {
    if (!open) return setBuffer('')
    const onKeyDown = (e: KeyboardEvent) => {
      const field = e.target instanceof Element && e.target.closest('input,textarea,[contenteditable]')
      if (field || e.ctrlKey || e.metaKey || e.altKey || e.key.length > 1) return
      e.preventDefault()
      setBuffer((text) => text + e.key)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open])

  return buffer
}
