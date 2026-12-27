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

/** True while the choice is the user's own and differs from the preset of the active site (AUT-3262). */
let picked = false

export function hasPickedLegalEntity(): boolean {
  return picked
}

/** The user's choice in the picker; choosing the preset again is no entry of their own. */
export function pickLegalEntity(next: string, presetId: string) {
  picked = next !== presetId
  setLegalEntityChoice(next)
}

export function setLegalEntityChoice(next: string) {
  if (!next) picked = false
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
