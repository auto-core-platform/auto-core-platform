import { useEffect, useRef, useState } from 'react'
import type { WorkshopOrder, WorkshopTask } from '@/api/types'
import { askFinishOrder } from '@/features/workshop/finish-order-gate'
import { settleLineEntries } from '@/features/workshop/settle-line-entries'
import type { useWorkshopTaskActions } from './useWorkshopTaskActions'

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
      if (!(await settleLineEntries(order.id))) return
      const open = latest.current.tasks.filter(isOpen)
      if (open.length === 1) await latest.current.taskActions.changeTaskStatus(open[0].id, 'DONE')
      else if (open.length > 1) await completeAll()
      // AUT-3886: declined work left only done tasks. Sending one as done again asks what is open and completes.
      else {
        const done = latest.current.tasks.find((task) => !task.customer_declined_at)
        if (done) await latest.current.taskActions.changeTaskStatus(done.id, 'DONE')
      }
    } finally {
      setRunning(false)
    }
  }

  return { running, run: () => void start() }
}
