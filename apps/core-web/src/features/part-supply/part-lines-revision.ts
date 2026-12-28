import type { WorkshopOrder } from '@/api/types'

/** What decides whether a part is missing: the part lines, their status and quantity, and the status of their task. */
export function partLinesRevision(tasks: WorkshopOrder['tasks']): string {
  return (tasks ?? [])
    .flatMap((task) =>
      (task.lineItems ?? [])
        .filter((line) => line.type === 'PART')
        .map((line) => [task.status, line.id, line.partExecutionStatus, line.qty].join(':')),
    )
    .join('|')
}
