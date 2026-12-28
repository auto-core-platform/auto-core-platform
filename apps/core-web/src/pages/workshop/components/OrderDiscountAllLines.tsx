import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { discountableNet, discountAllLines, type DiscountTask } from '@/components/workshop/discount-all-lines'
import { isDiscountAllowed, parseDiscount, type DiscountMode } from '@/components/workshop/line-discount'
import { DiscountModeSelect } from '@/components/workshop/LineDiscountField'
import type { TaskLineItem } from '@/components/workshop/TaskLineItemEditor'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { createWorkshopDiscountAllAction } from '@/features/actions/page-control-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { useStableRun } from '@/features/actions/use-stable-run'
import { formatCurrency } from '@/lib/format'

/** AUT-3889: one percent or EUR discount over all lines of the order, spread like the lines are priced. */
export function OrderDiscountAllLines({
  tasks,
  onTaskLineItemsChange,
}: {
  tasks: DiscountTask[]
  onTaskLineItemsChange: (taskId: string, items: TaskLineItem[]) => void
}) {
  const net = discountableNet(tasks)
  if (net <= 0) return null
  return <DiscountForm tasks={tasks} net={net} onTaskLineItemsChange={onTaskLineItemsChange} />
}

/** The button and Strg+K run the same action. */
function useDiscountAllAction(enabled: boolean, apply: () => void) {
  const { t } = useTranslation('workshop')
  const access = useActionAccess()
  const action = useMemo(() => createWorkshopDiscountAllAction(t), [t])
  const definitions = useMemo(() => [action], [action])
  const record = useMemo(() => ({ id: 'order', enabled }), [enabled])
  const run = useStableRun(apply)
  const runContext = useMemo(() => ({ run }), [run])
  usePublishPageActions(definitions, record, runContext, access)
  return { action, record, runContext, access, run }
}

function DiscountForm({
  tasks,
  net,
  onTaskLineItemsChange,
}: {
  tasks: DiscountTask[]
  net: number
  onTaskLineItemsChange: (taskId: string, items: TaskLineItem[]) => void
}) {
  const { t } = useTranslation('workshop')
  const [mode, setMode] = useState<DiscountMode>('PERCENTAGE')
  const [text, setText] = useState('')
  const value = text.trim() ? parseDiscount(text) : null
  const allowed = value !== null && isDiscountAllowed(mode, value, net)
  const refused = text.trim() !== '' && !allowed
  const max = mode === 'PERCENTAGE' ? '100 %' : formatCurrency(net)

  const { run, ...actionProps } = useDiscountAllAction(allowed, () => {
    if (!allowed) return
    discountAllLines(tasks, mode, value).forEach((task) => onTaskLineItemsChange(task.taskId, task.items))
    setText('')
  })

  return (
    <div className="rounded-xl border bg-card px-4 py-3">
      <div className="mb-1 flex items-center gap-1.5">
        <label htmlFor="order-discount-all" className="text-xs font-medium text-muted-foreground">
          {t('orderDiscount.label')}
        </label>
        <InfoHint label={t('orderDiscount.hintLabel')}>{t('orderDiscount.info')}</InfoHint>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id="order-discount-all"
          inputMode="decimal"
          className="h-11 w-24"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') run()
          }}
          aria-invalid={refused || undefined}
        />
        <DiscountModeSelect mode={mode} label={t('orderDiscount.mode')} onChange={setMode} />
        <RegistryActionButton {...actionProps} variant="outline" className="min-h-11" />
      </div>
      {refused && (
        <p role="alert" className="mt-1 text-xs text-destructive">
          {t('taskLineEditor.discountMax', { max })}
        </p>
      )}
    </div>
  )
}
