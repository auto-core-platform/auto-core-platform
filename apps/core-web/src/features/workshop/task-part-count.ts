interface CountedLine {
  type?: string | null
  partExecutionStatus?: string | null
}

const OPEN_PART_STATUSES = ['REQUESTED', 'PENDING_PICK']

/** Part lines and how many of them are not yet on the bench: "x von y offen". Cancelled ones do not count. */
export function countTaskParts(lines: ReadonlyArray<CountedLine>): { total: number; open: number } {
  const parts = lines.filter((line) => line.type === 'PART' && line.partExecutionStatus !== 'CANCELLED')
  return { total: parts.length, open: parts.filter((line) => OPEN_PART_STATUSES.includes(line.partExecutionStatus ?? '')).length }
}

export type TaskPartsState = 'open' | 'ordered' | 'ready' | 'used' | 'untracked'

/** One word for the parts of a task: open wins over ordered, ordered over ready. Free text parts have no stock step: only counted until the task is done. */
export function taskPartsState(
  task: { status: string; lineItems?: ReadonlyArray<CountedLine & { id?: string }> | null },
  isOrdered: (lineId: string) => boolean,
): { total: number; open: number; state: TaskPartsState } {
  const lines = task.lineItems ?? []
  const counted = countTaskParts(lines)
  const parts = lines.filter((line) => line.type === 'PART' && line.partExecutionStatus !== 'CANCELLED')
  if (counted.open > 0) {
    const waiting = parts.filter((line) => OPEN_PART_STATUSES.includes(line.partExecutionStatus ?? ''))
    return { ...counted, state: waiting.every((line) => line.id && isOrdered(line.id)) ? 'ordered' : 'open' }
  }
  if (task.status !== 'DONE' && parts.every((line) => !line.partExecutionStatus)) return { ...counted, state: 'untracked' }
  const used = task.status === 'DONE' || parts.every((line) => line.partExecutionStatus === 'CONSUMED')
  return { ...counted, state: used ? 'used' : 'ready' }
}
