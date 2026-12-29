import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { revealLineRow } from './revealTaskRow'

/** AUT-4400: `?task=…&line=…` (`&field=price`) opens the task, shows the line and then leaves the address again. */
export function useRevealLinkedLine(expandTask: (taskId: string) => void): void {
  const [params, setParams] = useSearchParams()
  const taskId = params.get('task')
  const lineId = params.get('line')
  const priceField = params.get('field') === 'price'

  useEffect(() => {
    if (!taskId || !lineId) return
    expandTask(taskId)
    revealLineRow(lineId, priceField)
    setParams(
      (current) => {
        const next = new URLSearchParams(current)
        next.delete('task')
        next.delete('line')
        next.delete('field')
        return next
      },
      { replace: true },
    )
  }, [taskId, lineId, priceField, expandTask, setParams])
}

/** The expanded task of the order page, which a link to one of its lines opens too. */
export function useExpandedTaskId() {
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null)
  useRevealLinkedLine(setExpandedTaskId)
  return [expandedTaskId, setExpandedTaskId] as const
}
