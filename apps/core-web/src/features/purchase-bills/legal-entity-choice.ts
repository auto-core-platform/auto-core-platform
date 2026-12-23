import { useSyncExternalStore } from 'react'

/**
 * Legal entity picked on the new-bill form (AUT-2882). Empty = the server takes the
 * entity of the active site. Kept outside the big form hook so that only the payload
 * builder and the picker know about it.
 */
let choice = ''
const listeners = new Set<() => void>()

export function getLegalEntityChoice(): string {
  return choice
}

export function setLegalEntityChoice(next: string) {
  choice = next
  listeners.forEach((listener) => listener())
}

export function useLegalEntityChoice(): string {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getLegalEntityChoice,
    getLegalEntityChoice,
  )
}
