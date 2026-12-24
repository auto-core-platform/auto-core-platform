import { useState } from 'react'
import type { CheckInChecklistAnswers } from './check-in-offline-store'

/** Tells whoever saved an answer whether the server took it, once it no longer waits on this device. */
function createAnswerOutcome() {
  const refused = new Set<string>()
  /** The answers that still wait on this device. */
  let open: CheckInChecklistAnswers = {}
  let waiting: Array<{ id: string; resolve: (saved: boolean) => void }> = []
  return {
    /** A new answer for these items is on its way. */
    reset: (ids: string[]) => ids.forEach((id) => refused.delete(id)),
    refuse: (answers: CheckInChecklistAnswers) => Object.keys(answers).forEach((id) => refused.add(id)),
    release: (stillOpen: CheckInChecklistAnswers) => {
      open = stillOpen
      const settled = waiting.filter(({ id }) => !open[id])
      waiting = waiting.filter(({ id }) => open[id])
      settled.forEach(({ id, resolve }) => resolve(!refused.has(id)))
    },
    /** Once the item's answer is no longer waiting: whether the server took it. */
    settled: (id: string): Promise<boolean> =>
      open[id]
        ? new Promise<boolean>((resolve) => waiting.push({ id, resolve }))
        : Promise.resolve(!refused.has(id)),
  }
}

export function useChecklistAnswerOutcome() {
  const [outcome] = useState(createAnswerOutcome)
  return outcome
}
