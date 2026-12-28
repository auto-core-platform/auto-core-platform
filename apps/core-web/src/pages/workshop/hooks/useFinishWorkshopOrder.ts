import { useEffect, useRef, useState } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { workshopKeys } from '@/api/workshop'
import type { WorkshopOrder, WorkshopTask } from '@/api/types'
import { focusInvalidLineField, hasInvalidLineField } from '@/features/workshop/invalid-line-fields'
import { askFinishOrder } from '@/features/workshop/finish-order-gate'
import type { useWorkshopTaskActions } from './useWorkshopTaskActions'

const POLL_MS = 60
const GIVE_UP_MS = 20_000
/** Pressing the button leaves the field before the click arrives, so its save may even have failed by then. */
const CLICK_MS = 1_000

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Leaves the open field, so it saves, and waits for all line saves. False when one failed, takes too long or a field is invalid. */
async function saveOpenEdits(queryClient: QueryClient): Promise<boolean> {
  const startedAt = Date.now()
  const mutationKey = workshopKeys.taskLineItemsSave()
  const cache = queryClient.getMutationCache()
  const underway = new Set(cache.findAll({ mutationKey, status: 'pending' }))
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  await wait(POLL_MS)
  // An invalid value is never sent, so no save would fail for it.
  if (hasInvalidLineField()) {
    focusInvalidLineField()
    return false
  }
  while (queryClient.isMutating({ mutationKey }) > 0) {
    if (Date.now() - startedAt > GIVE_UP_MS) return false
    await wait(POLL_MS)
  }
  return !cache
    .findAll({ mutationKey, status: 'error' })
    .some((save) => underway.has(save) || save.state.submittedAt >= startedAt - CLICK_MS)
}

const isOpen = (task: WorkshopTask) => task.status !== 'DONE'

/** "Fertigmelden": asks once, in the usual finish dialog; several open tasks are then done together. */
export function useFinishWorkshopOrder({
  order,
  tasks,
  taskActions,
}: {
  order: WorkshopOrder
  tasks: WorkshopTask[]
  taskActions: Pick<ReturnType<typeof useWorkshopTaskActions>, 'changeTaskStatus' | 'sendTaskStatus'>
}) {
  const { t } = useTranslation('workshop')
  const queryClient = useQueryClient()
  const [running, setRunning] = useState(false)
  // The saves before change the tasks while this runs.
  const latest = useRef({ order, tasks, taskActions })
  useEffect(() => {
    latest.current = { order, tasks, taskActions }
  })

  /** Asks for everything the finish needs before the first task changes; the last task then completes the order. */
  const completeAll = async () => {
    const { order: current, tasks: all, taskActions: actions } = latest.current
    const open = all.filter(isOpen)
    const last = open.at(-1)
    if (!last) return
    const afterwards = all.map((task) => (task.id === last.id ? task : { ...task, status: 'DONE' as const, done: true }))
    const decision = await askFinishOrder({ ...current, tasks: afterwards }, last.id, open.map((task) => task.id))
    if (!decision) return
    for (const task of open.slice(0, -1)) {
      // The failed task has said why; the ones before it stay done and the button is there again.
      if (!(await actions.sendTaskStatus(task.id, 'DONE', { among: all }))) return
    }
    await actions.sendTaskStatus(last.id, 'DONE', {
      among: afterwards,
      reason: decision.estimateOverrideReason,
      notifyCustomer: decision.notifyCustomer ? true : undefined,
      safetyDefectAnswer: decision.safetyDefectAnswer,
    })
  }

  const start = async () => {
    if (running) return
    setRunning(true)
    try {
      if (!(await saveOpenEdits(queryClient))) {
        toast.error(t('orderPage.finish.saveFailed'))
        return
      }
      // The answers of the saves reach the page with its next render.
      await wait(0)
      const open = latest.current.tasks.filter(isOpen)
      if (open.length === 1) await latest.current.taskActions.changeTaskStatus(open[0].id, 'DONE')
      else if (open.length > 1) await completeAll()
    } finally {
      setRunning(false)
    }
  }

  return { running, run: () => void start() }
}
