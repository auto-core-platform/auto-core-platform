import { useMemo, useState } from 'react'
import type { UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { createSalesOrderDiscountAllAction } from '@/features/actions/page-control-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { useStableRun } from '@/features/actions/use-stable-run'
import { parseLineDiscountPercent, withPercentDiscount } from './sales-order-discounts'
import type { SalesOrderForm } from './sales-order-form'

/** AUT-3381: one input that puts the same percentage on every line, once there is a line. */
export function SalesOrderBulkDiscount({ form }: { form: UseFormReturn<SalesOrderForm> }) {
  if (form.watch('items').length === 0) return null
  const applyToAll = (percent: number) =>
    form.setValue(
      'items',
      form.getValues('items').map((item) => withPercentDiscount(item, percent)),
      { shouldDirty: true },
    )
  return <DiscountForAllLines onApply={applyToAll} />
}

/** The input and its action (page button and Cmd+K). */
function DiscountForAllLines({ onApply }: { onApply: (percent: number) => void }) {
  const { t } = useTranslation('sales')
  const [text, setText] = useState('')
  const percent = parseLineDiscountPercent(text)
  const invalid = text.trim() !== '' && percent === null

  const access = useActionAccess()
  const action = useMemo(() => createSalesOrderDiscountAllAction(t), [t])
  const definitions = useMemo(() => [action], [action])
  const record = useMemo(() => ({ id: 'new', enabled: percent !== null }), [percent])
  const run = useStableRun(() => {
    if (percent !== null) onApply(percent)
  })
  const context = useMemo(() => ({ run }), [run])
  usePublishPageActions(definitions, record, context, access)

  return (
    <div className="px-4 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor="sales-order-discount-all" className="text-xs font-medium text-muted-foreground">
          {t('orders.discounts.allLabel')}
        </Label>
        <Input
          id="sales-order-discount-all"
          inputMode="decimal"
          className="h-8 w-20 pointer-coarse:min-h-11"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return
            event.preventDefault()
            run()
          }}
          aria-invalid={invalid || undefined}
        />
        <RegistryActionButton
          action={action}
          record={record}
          runContext={context}
          access={access}
          variant="ghost"
          size="sm"
          className="pointer-coarse:min-h-11"
        />
      </div>
      {invalid && (
        <p role="alert" className="mt-1 text-xs text-destructive">
          {t('orders.create.errors.discountInvalid')}
        </p>
      )}
    </div>
  )
}
