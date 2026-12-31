import { useEffect } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'

import { FOCUS_TASK_PARAM } from '@/features/workshop/new-estimate-prefill'

const POLL_MS = 50
const GIVE_UP_MS = 10_000

/** Scrolls the row of the task into view; false while it is not on the page yet. */
function showTaskRow(taskId: string): boolean {
  const row = document.querySelector<HTMLElement>(`[data-workshop-task-id="${CSS.escape(taskId)}"]`)
  row?.scrollIntoView?.({ block: 'start' })
  return row !== null
}

/**
 * `?focusTask=<id>` (set after "Neuer Kostenvoranschlag" or an accepted finding) opens that task and puts the cursor
 * in its position search as soon as the editor is on screen, then removes the param. Gives up quietly after a few
 * seconds. Without an anchor in the URL the task also scrolls into view.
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
    let rowShown = hash !== ''
    const finish = () => {
      // Keep the hash: `#estimate-version-N` still marks the estimate card after the param is gone.
      const next = new URLSearchParams(searchParams)
      next.delete(FOCUS_TASK_PARAM)
      const search = next.toString()
      navigate({ search: search ? `?${search}` : '', hash }, { replace: true })
    }
    const tick = () => {
      rowShown ||= showTaskRow(taskId)
      const search = document.querySelector<HTMLInputElement>(
        `[data-workshop-task-editor="${CSS.escape(taskId)}"] [data-line-entry]`,
      )
      if (search) {
        // No scroll with an anchor: its estimate card stays in view.
        search.focus({ preventScroll: true })
        if (!hash) search.scrollIntoView?.({ block: 'nearest' })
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
