import { useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'

import { FOCUS_TASK_PARAM } from '@/features/workshop/new-estimate-prefill'

const POLL_MS = 50
const GIVE_UP_MS = 10_000

/**
 * `?focusTask=<id>` (set after "Neuer Kostenvoranschlag") opens that task and puts the cursor in its position
 * search as soon as the editor is on screen, then removes the param. Gives up quietly after a few seconds.
 */
export function useFocusTaskPositionSearch(onExpandTask: (taskId: string) => void) {
  const [searchParams, setSearchParams] = useSearchParams()
  const taskId = searchParams.get(FOCUS_TASK_PARAM)

  useEffect(() => {
    if (!taskId) return
    onExpandTask(taskId)
    const startedAt = Date.now()
    let timer = 0
    const finish = () =>
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          next.delete(FOCUS_TASK_PARAM)
          return next
        },
        { replace: true },
      )
    const tick = () => {
      const search = document.querySelector<HTMLInputElement>(
        `[data-workshop-task-editor="${CSS.escape(taskId)}"] input`,
      )
      if (search) {
        search.focus()
        finish()
      } else if (Date.now() - startedAt > GIVE_UP_MS) {
        finish()
      } else {
        timer = window.setTimeout(tick, POLL_MS)
      }
    }
    tick()
    return () => window.clearTimeout(timer)
  }, [taskId, onExpandTask, setSearchParams])
}
