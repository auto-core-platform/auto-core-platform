import { useEffect, useState } from 'react'

import { noteDataTableRowFromElement } from '@/features/shortcuts/shortcut-guard'

export function useGlobalSearchShortcut() {
  const [searchOpen, setSearchOpen] = useState(false)

  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (event.key === 'k' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        if (event.target instanceof Element) noteDataTableRowFromElement(event.target)
        setSearchOpen((open) => !open)
      }
    }
    document.addEventListener('keydown', down)
    return () => document.removeEventListener('keydown', down)
  }, [])

  return [searchOpen, setSearchOpen] as const
}
