import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { useActionAccess } from '@/features/actions/use-action-access'
import {
  createSalesOrderFinishAction,
  createSalesOrderRemoveLineAction,
  type LineRemoveContext,
  type LineRemoveRecord,
} from '@/features/actions/page-control-actions'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { useStableRun } from '@/features/actions/use-stable-run'

export type SalesOrderLineRemoval = {
  definitions: ReturnType<typeof createSalesOrderRemoveLineAction>[]
  record: LineRemoveRecord
  context: LineRemoveContext
  access: ReturnType<typeof useActionAccess>
}

/** "Remove line" of the order form as one registry action with a child per line (page buttons and Cmd+K). */
export function useSalesOrderLineRemoval(
  fields: readonly { id: string }[],
  labels: readonly string[],
  remove: (index: number) => void,
): SalesOrderLineRemoval {
  const { t } = useTranslation('sales')
  const access = useActionAccess()
  const action = useMemo(() => createSalesOrderRemoveLineAction(t), [t])
  const definitions = useMemo(() => [action], [action])
  const labelKey = labels.join('\u0000')
  const fieldKey = fields.map((field) => field.id).join('\u0000')
  const record = useMemo(
    () => ({
      id: 'new',
      lines: fieldKey
        ? fieldKey.split('\u0000').map((key, index) => ({ key, label: labelKey.split('\u0000')[index] || String(index + 1) }))
        : [],
    }),
    [fieldKey, labelKey],
  )
  const removeByKey = useStableRun((key: string) => {
    const index = fields.findIndex((field) => field.id === key)
    if (index >= 0) remove(index)
  })
  const context = useMemo(() => ({ removeLine: removeByKey }), [removeByKey])
  usePublishPageActions(definitions, record, context, access)
  return { definitions, record, context, access }
}

/** "Create order" (or quote) of the new customer order as a registry action (page button and Cmd+K). */
export function useSalesOrderFinishAction(done: () => void, enabled = true, isQuote = false) {
  const { t } = useTranslation('sales')
  const access = useActionAccess()
  const action = useMemo(() => createSalesOrderFinishAction(t, isQuote), [t, isQuote])
  const definitions = useMemo(() => [action], [action])
  const record = useMemo(() => ({ id: 'new', enabled }), [enabled])
  const run = useStableRun(done)
  const context = useMemo(() => ({ run }), [run])
  usePublishPageActions(definitions, record, context, access)
  return { action, record, context, access }
}
