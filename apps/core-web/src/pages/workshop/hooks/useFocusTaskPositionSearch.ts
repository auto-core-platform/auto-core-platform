import { useEffect } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'

import { FOCUS_TASK_PARAM } from '@/features/workshop/new-estimate-prefill'

const POLL_MS = 50
const GIVE_UP_MS = 10_000

/**
 * `?focusTask=<id>` (set after "Neuer Kostenvoranschlag") opens that task and puts the cursor in its position
 * search as soon as the editor is on screen, then removes the param. Gives up quietly after a few seconds.
 */
export function useFocusTaskPositionSearch(onExpandTask: (taskId: string) => void) {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const { hash } = useLocation()
  const taskId = searchParams.get(FOCUS_TASK_PARAM)

  useEffect(() => {
    if (!taskId) return
    onExpandTask(taskId)
    const startedAt = Date.now()
    let timer = 0
    const finish = () => {
      // Keep the hash: `#estimate-version-N` still marks the estimate card after the param is gone.
      const next = new URLSearchParams(searchParams)
      next.delete(FOCUS_TASK_PARAM)
      const search = next.toString()
      navigate({ search: search ? `?${search}` : '', hash }, { replace: true })
    }
    const tick = () => {
      const search = document.querySelector<HTMLInputElement>(
        `[data-workshop-task-editor="${CSS.escape(taskId)}"] [data-line-entry]`,
      )
      if (search) {
        // No scroll: the estimate card of the anchor stays in view.
        search.focus({ preventScroll: true })
        finish()
      } else if (Date.now() - startedAt > GIVE_UP_MS) {
        finish()
      } else {
        timer = window.setTimeout(tick, POLL_MS)
      }
    }
    tick()
    return () => window.clearTimeout(timer)
  }, [taskId, onExpandTask, navigate, hash, searchParams])
}
