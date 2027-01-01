import { useMemo } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { createSalesOrderSaveOwnChangesAction } from '@/features/actions/page-control-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { useStableRun } from '@/features/actions/use-stable-run'
import { formatCurrency, formatQuantityLocalized } from '@/lib/format'
import type { SalesOrderItemForm } from './sales-order-form'
import type { SalesOrderLineField, SalesOrderLineNote } from './sales-order-line-merge'
import type { SalesOrderConflict } from './useSyncedSalesOrderDraft'

/** The other person's value of a field both people changed. */
function theirValue(t: TFunction<'sales'>, item: SalesOrderItemForm, field: SalesOrderLineField, language: string) {
  const values: Record<SalesOrderLineField, () => string> = {
    description: () => item.description,
    article: () => t('orders.detail.conflict.otherArticle'),
    quantity: () => formatQuantityLocalized(String(item.quantity), language),
    price: () => formatCurrency(item.unit_price),
    tax: () => `${item.tax_rate} %`,
    discount: () =>
      item.line_discount_value == null
        ? t('orders.detail.conflict.noDiscount')
        : item.line_discount_type === 'PERCENTAGE'
          ? `${item.line_discount_value} %`
          : formatCurrency(Number(item.line_discount_value)),
    core: () => t('orders.detail.conflict.otherAnswer'),
  }
  return `${t(`orders.detail.conflict.fields.${field}`)} ${values[field]()}`
}

function noteText(t: TFunction<'sales'>, note: SalesOrderLineNote, language: string) {
  if (note.kind !== 'changed') return t(`orders.detail.conflict.${note.kind}`, { line: note.line })
  const values = note.fields.map((field) => theirValue(t, note.theirs, field, language)).join(', ')
  return t('orders.detail.conflict.changed', { line: note.line, values })
}

/** Shown after a rejected save: the other person's lines are already in the form, the user's entries too. */
export function SalesOrderConflictNotice({
  conflict,
  onSave,
}: {
  conflict: SalesOrderConflict
  onSave: () => void
}) {
  const { t, i18n } = useTranslation('sales')
  const access = useActionAccess()
  const action = useMemo(() => createSalesOrderSaveOwnChangesAction(t), [t])
  const definitions = useMemo(() => [action], [action])
  const record = useMemo(() => ({ id: 'new', enabled: true }), [])
  const run = useStableRun(onSave)
  const context = useMemo(() => ({ run }), [run])
  usePublishPageActions(definitions, record, context, access)

  return (
    <Alert data-testid="sales-order-conflict">
      <AlertTitle as="h3">
        {conflict.changedBy
          ? t('orders.detail.conflict.titleBy', { name: conflict.changedBy })
          : t('orders.detail.conflict.title')}
      </AlertTitle>
      <AlertDescription className="space-y-2">
        <p>{t('orders.detail.conflict.body')}</p>
        {conflict.notes.length > 0 && (
          <ul className="list-disc pl-4">
            {conflict.notes.map((note, index) => (
              <li key={index}>{noteText(t, note, i18n.language)}</li>
            ))}
          </ul>
        )}
        <RegistryActionButton
          action={action}
          record={record}
          runContext={context}
          access={access}
          variant="default"
          className="max-sm:min-h-11"
        />
      </AlertDescription>
    </Alert>
  )
}
