/**
 * Photo uploads, photo deletes and draft saves all bump the check-in revision. They run one at a time per order, and each
 * reads the newest revision when its turn comes, so they never send each other a stale `expected_revision`.
 */
const chains = new Map<string, Promise<unknown>>()
const latestRevisions = new Map<string, number>()

export function runWithCheckInRevision<T>(orderId: string, task: () => Promise<T>): Promise<T> {
  const next = (chains.get(orderId) ?? Promise.resolve()).then(task)
  chains.set(orderId, next.catch(() => undefined))
  return next
}

export function noteCheckInRevision(orderId: string, revision: number): void {
  latestRevisions.set(orderId, Math.max(revision, latestRevisions.get(orderId) ?? 0))
}

/** The newer of the caller's revision and the one the last upload or delete returned. */
export function currentCheckInRevision(orderId: string, known: number): number {
  return Math.max(known, latestRevisions.get(orderId) ?? 0)
}

/** One revision-bumping request: waits its turn, sends the newest revision and remembers the one returned. */
export function sendAtCurrentRevision<T extends { revision: number }>(
  orderId: string,
  known: () => number,
  send: (revision: number) => Promise<T>,
): Promise<T> {
  return runWithCheckInRevision(orderId, async () => {
    const result = await send(currentCheckInRevision(orderId, known()))
    noteCheckInRevision(orderId, result.revision)
    return result
  })
}

export function resetCheckInRevisionLock(): void {
  chains.clear()
  latestRevisions.clear()
}
