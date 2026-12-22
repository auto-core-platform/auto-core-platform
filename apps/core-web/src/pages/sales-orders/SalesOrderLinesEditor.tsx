import { useEffect, useMemo } from 'react'
import { useFieldArray, useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import type { SalesOrder } from '@/api/types'
import { useAccess } from '@/access/use-access'
import { DocumentSaveIndicator } from '@/components/document-save/DocumentSaveIndicator'
import { useBeforeUnloadGuard } from '@/hooks/useBeforeUnloadGuard'
import { InfoHint } from '@/components/ui/info-hint'
import { canUpdateSalesOrder } from '@/features/actions/action-role-predicates'
import { SalesOrderLinesCard, toSalesOrderPayload } from './SalesOrderCreate'
import { orderItemsToForm, type SalesOrderForm, type SalesOrderPayload } from './sales-order-form'
import { registerOrderFlush } from './sales-order-edit-flush'
import { useSalesOrderDraft } from './useSalesOrderDraft'
import { useSalesOrderLeaveGuard } from './useSalesOrderLeaveGuard'
import { SalesOrderRetrySaveButton } from './SalesOrderRetrySaveButton'
import { useSalesOrderReleasePicksHandler } from './use-sales-order-release-picks-handler'

/** Order lines stay editable until an invoice exists for the order. */
export function isSalesOrderEditable(order: Pick<SalesOrder, 'status' | 'invoice'>): boolean {
  return order.status !== 'INVOICED' && !order.invoice
}

/** Detail-page save body: lines only, so a stale form never overwrites customer or notes edited elsewhere. */
export function toItemsPayload(data: SalesOrderForm): SalesOrderPayload {
  return { items: toSalesOrderPayload(data).items }
}

/** Same line editor as the create page, saved automatically into the stored order. */
export function SalesOrderLinesEditor({
  order,
  onBlockedChange,
}: {
  order: SalesOrder
  /** True while a save is running, failed or the lines are invalid: no invoice from this state. */
  onBlockedChange: (blocked: boolean) => void
}) {
  const form = useForm<SalesOrderForm>({
    defaultValues: { customer_id: order.customer.id, notes: '', items: orderItemsToForm(order.items) },
  })
  const lines = useFieldArray({ control: form.control, name: 'items' })
  const draft = useSalesOrderDraft(form, toItemsPayload, order.id)
  const { saveStatus, flush, hasUnsavedEntries } = draft
  const leaveDialog = useSalesOrderLeaveGuard(form, draft)
  const blocked = saveStatus === 'saving' || saveStatus === 'error' || saveStatus === 'invalid'
  useEffect(() => registerOrderFlush(order.id, flush))
  useEffect(() => {
    onBlockedChange(blocked)
    return () => onBlockedChange(false)
  }, [blocked, onBlockedChange])
  useBeforeUnloadGuard(blocked || hasUnsavedEntries())
  const access = useAccess()
  const releasePicks = useSalesOrderReleasePicksHandler()
  const storedItems = useMemo(() => Object.fromEntries(order.items.map((item) => [item.id, item])), [order.items])
  const initialSkus = useMemo(
    () =>
      Object.fromEntries(
        order.items.flatMap((item) =>
          item.catalog_item_id && item.catalog_item?.sku ? [[item.catalog_item_id, item.catalog_item.sku]] : [],
        ),
      ),
    [order.items],
  )
  const canRelease = canUpdateSalesOrder(access)

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-end gap-2">
        <DocumentSaveIndicator status={saveStatus} />
        {saveStatus === 'error' && <SalesOrderRetrySaveButton onRetry={() => void flush()} />}
      </div>
      {leaveDialog}
      <SalesOrderLinesCard
        form={form}
        lines={lines}
        orderId={order.id}
        initialSkus={initialSkus}
        picks={{
          storedItems,
          onReleaseLine: canRelease ? (itemId) => releasePicks(order.id, itemId) : undefined,
        }}
      />
    </div>
  )
}

/** Read-only lines with the reason: an invoice already exists. */
export function SalesOrderLockedNotice() {
  const { t } = useTranslation('sales')
  return (
    <div className="flex items-center gap-2 text-sm text-muted-foreground" data-testid="sales-order-locked-notice">
      <span>{t('orders.detail.lockedTitle')}</span>
      <InfoHint label={t('orders.detail.lockedAria')}>{t('orders.detail.lockedHint')}</InfoHint>
    </div>
  )
}
