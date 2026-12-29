import type { WorkshopTask } from '@/api/types'
import { billedHours, clockedHours, isClockRunning, laborLinesOf } from './clocked-time'

export interface MissingWorkRow {
  taskId: string
  title: string
  /** `noLine`: clocked time without any labor line. `overBilled`: more clocked than billed. */
  kind: 'noLine' | 'overBilled'
  clocked: number
  billed: number
  running: boolean
  /** The one labor line "Übernehmen" sets; null where it is not clear which line or quantity to change. */
  applyLineId: string | null
}

/** AUT-4060: clocked time that the bill does not contain. A fixed price is agreed, so it is never listed. */
export function missingWork(tasks: WorkshopTask[], billedLineItemIds: string[] | undefined, now: number): MissingWorkRow[] {
  const invoiced = new Set(billedLineItemIds ?? [])
  return tasks.flatMap((task) => {
    const lines = laborLinesOf(task)
    const clocked = clockedHours(task, now)
    const billed = billedHours(task)
    if (clocked <= billed || lines.some((line) => line.isFixedPrice)) return []
    const only = lines.length === 1 ? lines[0].id : undefined
    return [{
      taskId: task.id,
      title: task.title,
      kind: lines.length === 0 ? ('noLine' as const) : ('overBilled' as const),
      clocked,
      billed,
      running: isClockRunning(task),
      applyLineId: only && !invoiced.has(only) ? only : null,
    }]
  })
}
