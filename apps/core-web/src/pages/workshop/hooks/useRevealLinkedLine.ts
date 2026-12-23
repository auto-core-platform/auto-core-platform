import { useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import { revealLineRow } from './revealTaskRow'

/** AUT-4400: `?task=…&line=…` opens the task, shows the line and then leaves the address again. */
export function useRevealLinkedLine(expandTask: (taskId: string) => void): void {
  const [params, setParams] = useSearchParams()
  const taskId = params.get('task')
  const lineId = params.get('line')

  useEffect(() => {
    if (!taskId || !lineId) return
    expandTask(taskId)
    revealLineRow(lineId)
    setParams(
      (current) => {
        const next = new URLSearchParams(current)
        next.delete('task')
        next.delete('line')
        return next
      },
      { replace: true },
    )
  }, [taskId, lineId, expandTask, setParams])
}
