import { useEffect, useRef, useState, type KeyboardEvent } from 'react'

/**
 * Server-filtered cmdk lists mark nothing on their own, so Enter does nothing.
 * Keeps the arrow-picked id while it is still listed, else the first hit (none: '').
 */
export function useCommandFirstHit(ids: string[]) {
  const [picked, setPicked] = useState('')
  const value = ids.includes(picked) ? picked : (ids[0] ?? '')
  return { value, onValueChange: setPicked }
}

/**
 * Plain search input above a list of hit buttons: Enter takes the only hit
 * (never on an empty list or while the typed term is not searched yet), ArrowDown moves into the list, arrows walk it.
 */
export function useSearchHitKeys<T, E extends HTMLElement = HTMLElement>(hits: T[], onPick: (hit: T) => void, settled = true) {
  const listRef = useRef<E>(null)
  const buttons = () => Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])

  const onInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || !settled) return
    if (event.key === 'Enter' && hits.length === 1) {
      event.preventDefault()
      onPick(hits[0])
    } else if (event.key === 'ArrowDown' && buttons().length > 0) {
      event.preventDefault()
      buttons()[0].focus()
    }
  }

  // Native listener: the list is a plain container, not a widget of its own.
  useEffect(() => {
    const list = listRef.current
    if (!list) return
    const onListKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
      const all = buttons()
      const next = all.indexOf(document.activeElement as HTMLButtonElement) + (event.key === 'ArrowDown' ? 1 : -1)
      if (next < 0 || next >= all.length) return
      event.preventDefault()
      all[next].focus()
    }
    list.addEventListener('keydown', onListKeyDown)
    return () => list.removeEventListener('keydown', onListKeyDown)
  })

  return { listRef, onInputKeyDown }
}
