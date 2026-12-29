import { useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'

import type { WorkshopTask } from '@/api/types'
import type { TaskLineItem } from '@/components/workshop/TaskLineItemEditor'
import { createApplyClockedHoursAction, type ApplyClockedHoursRunContext } from '@/features/actions/apply-clocked-hours-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { useNow } from '@/hooks/use-now'
import { HOURS_FORMAT, isClockRunning } from '@/features/workshop/clocked-time'
import { missingWork, type MissingWorkRow } from '@/features/workshop/missing-work'
import { formatNumber } from '@/lib/format'
import { toTaskLineItems } from './TaskList'

interface CheckoutMissingWorkProps {
  orderId: string
  tasks: WorkshopTask[]
  billedLineItemIds?: string[]
  /** False once the order is billed or for a role that cannot edit positions. */
  canEdit: boolean
  onUpdateTaskLines: (taskId: string, update: (lineItems: WorkshopTask['lineItems']) => TaskLineItem[]) => Promise<boolean>
}

/** AUT-4060 "Was fehlt noch?": clocked time the bill does not contain. A hint only, it never blocks. */
export function CheckoutMissingWork({ orderId, tasks, billedLineItemIds, canEdit, onUpdateTaskLines }: CheckoutMissingWorkProps) {
  const { t } = useTranslation('workshop')
  const access = useActionAccess()
  const now = useNow(tasks.some(isClockRunning))
  const rows = missingWork(tasks, billedLineItemIds, now)
  // Published to Cmd+K: stable as long as the rows are, and it saves with the current handler.
  const update = useRef(onUpdateTaskLines)
  useEffect(() => {
    update.current = onUpdateTaskLines
  })
  const context = useMemo<ApplyClockedHoursRunContext>(() => ({
    apply: (row) => void update.current(row.taskId, (lineItems) =>
      toTaskLineItems({ id: row.taskId, lineItems }).map((line) => (line.id === row.applyLineId ? { ...line, qty: row.clocked } : line))),
  }), [])
  const applicable = JSON.stringify(canEdit ? rows.filter((row) => row.applyLineId !== null) : [])
  const actions = useMemo(
    () => (JSON.parse(applicable) as MissingWorkRow[]).map((row) => ({ row, action: createApplyClockedHoursAction(t('missingWork.applyFor', { task: row.title }), row) })),
    [applicable, t],
  )
  const definitions = useMemo(() => actions.map(({ action }) => action), [actions])
  const record = useMemo(() => ({ id: orderId }), [orderId])
  usePublishCurrentRecordActions('workshop_order', record, definitions, context, access, t('missingWork.title'))

  if (rows.length === 0) return null
  const hours = (value: number) => formatNumber(value, HOURS_FORMAT)
  const text = (row: MissingWorkRow) =>
    t(`missingWork.${row.kind}`, { clocked: hours(row.clocked), billed: hours(row.billed) })

  return (
    <section className='rounded-lg border px-3 py-2 text-sm' data-testid='checkout-missing-work'>
      <h3 className='font-medium text-warning'>{t('missingWork.title')}</h3>
      <ul className='divide-y'>
        {rows.map((row) => {
          const apply = actions.find((entry) => entry.row.taskId === row.taskId)
          return (
            <li key={row.taskId} className='flex min-h-11 flex-wrap items-center justify-between gap-x-3 py-1'>
              <span className='min-w-0 break-words'>
                <span className='font-medium'>{row.title}</span>: {text(row)}
                {row.running ? <span className='text-warning'> · {t('missingWork.running')}</span> : null}
              </span>
              {apply ? (
                <RegistryActionButton
                  action={{ ...apply.action, label: t('missingWork.apply') }}
                  record={record}
                  runContext={context}
                  access={access}
                  variant='outline'
                  size='sm'
                  showIcon={false}
                  className='ml-auto max-md:min-h-11'
                  aria-label={apply.action.label}
                />
              ) : null}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
