/**
 * Draft saves and photo uploads both check and bump the check-in revision. This tab runs them
 * one after the other and remembers the newest revision, so its own writes never conflict.
 */
const lanes = new Map<string, Promise<unknown>>()
const revisions = new Map<string, number>()

export function inCheckInWriteLane<T>(checkInId: string, task: () => Promise<T>): Promise<T> {
  const result = (lanes.get(checkInId) ?? Promise.resolve()).then(task)
  lanes.set(
    checkInId,
    result.catch(() => undefined),
  )
  return result
}

export function noteCheckInRevision(checkInId: string, revision: number): void {
  revisions.set(checkInId, latestCheckInRevision(checkInId, revision))
}

export function latestCheckInRevision(checkInId: string, known: number): number {
  return Math.max(known, revisions.get(checkInId) ?? 0)
}

export function resetCheckInWriteLanes(): void {
  lanes.clear()
  revisions.clear()
}
