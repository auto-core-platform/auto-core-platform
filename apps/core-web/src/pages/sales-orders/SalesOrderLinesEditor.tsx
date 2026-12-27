import { useEffect, useMemo } from 'react'
import { ReplacedPartNote } from '@/components/ReplacedPartNote'
import { useFieldArray, useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { salesOrderDetailQueryOptions } from '@/api/sales-orders'
import type { SalesOrder } from '@/api/types'
import { useAccess } from '@/access/use-access'
import { InfoHint } from '@/components/ui/info-hint'
import { canUpdateSalesOrder } from '@/features/actions/action-role-predicates'
import { SalesOrderLinesCard, toSalesOrderPayload } from './SalesOrderCreate'
import { orderItemsToForm, type SalesOrderForm, type SalesOrderPayload } from './sales-order-form'
import { registerOrderFlush } from './sales-order-edit-flush'
import { SalesOrderConflictNotice } from './SalesOrderConflictNotice'
import { useSyncedSalesOrderDraft } from './useSyncedSalesOrderDraft'
import { useSalesOrderLeaveGuard } from './useSalesOrderLeaveGuard'
import { SalesOrderSaveState } from './SalesOrderSaveState'
import { useSalesOrderReleasePicksHandler } from './use-sales-order-release-picks-handler'

/** Order lines stay editable until the order is cancelled or an invoice exists for it. */
export function isSalesOrderEditable(order: Pick<SalesOrder, 'status' | 'invoice'>): boolean {
  return order.status !== 'INVOICED' && order.status !== 'CANCELLED' && !order.invoice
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
  const draft = useSyncedSalesOrderDraft(form, toItemsPayload, order, lines)
  const { saveStatus, flush, conflict, saveOwnChanges, hasUnsavedEntries, keepsLineId } = draft
  const leaveDialog = useSalesOrderLeaveGuard(form, { ...draft, held: Boolean(conflict) })
  // Unsaved input counts too: the invoice prompt names the price warnings of the stored lines.
  const blocked =
    Boolean(conflict) || saveStatus === 'saving' || saveStatus === 'error' || saveStatus === 'invalid' || hasUnsavedEntries()
  const queryClient = useQueryClient()
  useEffect(() =>
    registerOrderFlush(order.id, flush, {
      hasUnsaved: hasUnsavedEntries,
      // The save has written its lines into this cache entry already.
      savedOrder: () => queryClient.ensureQueryData(salesOrderDetailQueryOptions(order.id)),
    }),
  )
  useEffect(() => {
    onBlockedChange(blocked)
    return () => onBlockedChange(false)
  }, [blocked, onBlockedChange])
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
  const storedReasons = useMemo(
    () =>
      new Map(
        order.items.flatMap((item) =>
          item.price_group_code
            ? [[item.id, { groupCode: item.price_group_code, ruleName: item.price_rule_name }] as const]
            : [],
        ),
      ),
    [order.items],
  )

  return (
    <div className="space-y-2">
      <SalesOrderSaveState status={saveStatus} canRetry={!conflict} onRetry={() => void flush()} />
      {leaveDialog}
      {conflict && <SalesOrderConflictNotice conflict={conflict} onSave={saveOwnChanges} />}
      {order.items.map((item) => (
        <ReplacedPartNote
          key={item.id}
          itemNo={item.catalog_item?.sku}
          replacesItemNo={item.replaces_item_no}
          listPrice={item.replacement_list_price}
          unitPrice={item.unit_price}
        />
      ))}
      <SalesOrderLinesCard
        form={form}
        lines={lines}
        orderId={order.id}
        initialSkus={initialSkus}
        siteId={order.site_id}
        storedReasons={storedReasons}
        checkedLines={order.items}
        picks={{
          storedItems,
          keepsLineId,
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
