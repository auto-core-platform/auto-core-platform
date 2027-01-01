import { useEffect, useMemo, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useFieldArray, useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import type { SalesOrder } from '@/api/types'
import { InfoHint } from '@/components/ui/info-hint'
import type { DocumentSaveStatus } from '@/hooks/useDebouncedAutoSave'
import { SalesOrderLinesCard, toSalesOrderPayload } from './SalesOrderCreate'
import { orderItemsToForm, type SalesOrderForm, type SalesOrderPayload } from './sales-order-form'
import { hasPickedColumn } from '@/features/actions/action-role-predicates'
import type { LineParts } from './useCounterEntry'
import { useRegisterOrderFlush } from './useRegisterOrderFlush'
import { SalesOrderConflictNotice } from './SalesOrderConflictNotice'
import { useSyncedSalesOrderDraft } from './useSyncedSalesOrderDraft'
import { useSalesOrderLeaveGuard } from './useSalesOrderLeaveGuard'
import type { SalesOrderTotals } from './SalesOrderTotalsBar'
import { SalesOrderSaveState } from './SalesOrderSaveState'
import { SalesOrderPickAllButton } from './SalesOrderPickAllButton'
import { useSalesOrderLinePickHandlers } from './use-sales-order-line-pick-handlers'

/** Order lines stay editable until the order is cancelled or handed over, or an invoice exists for it. */
export function isSalesOrderEditable(order: Pick<SalesOrder, 'status' | 'invoice'>): boolean {
  const closed = ['INVOICED', 'DELIVERED', 'CANCELLED', 'QUOTE_REJECTED'].includes(order.status)
  return !closed && !order.invoice
}

/** Detail-page save body: lines only, so a stale form never overwrites customer or notes edited elsewhere. */
export function toItemsPayload(data: SalesOrderForm): SalesOrderPayload {
  return { items: toSalesOrderPayload(data).items }
}

/** Why nothing can go out from the lines right now; `saving` passes by itself. */
export type LinesBlock = 'saving' | 'conflict' | 'failed' | 'invalid'

function linesBlock(conflict: boolean, status: DocumentSaveStatus, unsaved: boolean): LinesBlock | null {
  if (conflict) return 'conflict'
  if (status === 'error') return 'failed'
  if (status === 'invalid') return 'invalid'
  return status === 'saving' || unsaved ? 'saving' : null
}

/** Same line editor as the create page, saved automatically into the stored order. */
export function SalesOrderLinesEditor({
  order,
  onBlockedChange,
  saveSlot,
  renderTotals,
}: {
  order: SalesOrder
  /** While a save is running, failed or the lines are invalid: no invoice from this state. */
  onBlockedChange: (blocked: LinesBlock | null) => void
  /** Place of the save state in the page header; without it, above the lines. */
  saveSlot?: HTMLElement | null
  renderTotals?: (totals: SalesOrderTotals) => ReactNode
}) {
  const form = useForm<SalesOrderForm>({
    defaultValues: { customer_id: order.customer.id, notes: '', items: orderItemsToForm(order.items) },
  })
  const lines = useFieldArray({ control: form.control, name: 'items' })
  // Line prices are previewed for the order's customer, who can change while the editor is open.
  useEffect(() => form.setValue('customer_id', order.customer.id), [form, order.customer.id])
  const draft = useSyncedSalesOrderDraft(form, toItemsPayload, order, lines)
  const { saveStatus, flush, conflict, saveOwnChanges, hasUnsavedEntries, keepsLineId } = draft
  const leaveDialog = useSalesOrderLeaveGuard(form, { ...draft, held: Boolean(conflict) })
  // Unsaved input counts too: the invoice prompt names the price warnings of the stored lines.
  const blocked = linesBlock(Boolean(conflict), saveStatus, hasUnsavedEntries())
  useRegisterOrderFlush(order.id, flush, hasUnsavedEntries)
  useEffect(() => {
    onBlockedChange(blocked)
    return () => onBlockedChange(null)
  }, [blocked, onBlockedChange])
  const lineHandlers = useSalesOrderLinePickHandlers(order)
  const storedItems = useMemo(() => Object.fromEntries(order.items.map((item) => [item.id, item])), [order.items])
  const initialParts = useMemo<LineParts>(
    () =>
      Object.fromEntries(
        order.items.flatMap((item) =>
          item.catalog_item_id && item.catalog_item
            ? [[item.catalog_item_id, { sku: item.catalog_item.sku, unit: item.catalog_item.unit }]]
            : [],
        ),
      ),
    [order.items],
  )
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

  const saveState = <SalesOrderSaveState status={saveStatus} canRetry={!conflict} onRetry={() => void flush()} />

  return (
    <div className="space-y-2">
      {saveSlot ? createPortal(saveState, saveSlot) : saveState}
      {leaveDialog}
      {conflict && <SalesOrderConflictNotice conflict={conflict} onSave={saveOwnChanges} />}
      <SalesOrderLinesCard
        form={form}
        lines={lines}
        orderId={order.id}
        initialParts={initialParts}
        siteId={order.site_id}
        storedReasons={storedReasons}
        checkedLines={order.items}
        coreOrder={order}
        picks={{ storedItems, keepsLineId, showState: hasPickedColumn(order), ...lineHandlers }}
        headerAction={<SalesOrderPickAllButton order={order} />}
        renderTotals={renderTotals}
      />
    </div>
  )
}

function lockedHintKey({ status, invoice }: Pick<SalesOrder, 'status' | 'invoice'>) {
  if (status === 'DELIVERED') return 'orders.detail.lockedDeliveredHint'
  return invoice?.status === 'DRAFT' ? 'orders.detail.lockedDraftHint' : 'orders.detail.lockedHint'
}

/** Beside the title of read-only lines: an invoice or its draft exists. The status says it once the order is invoiced or delivered. */
export function SalesOrderLockedNotice({ order }: { order: Pick<SalesOrder, 'status' | 'invoice'> }) {
  const { t } = useTranslation('sales')
  const isDraft = order.invoice?.status === 'DRAFT'
  return (
    <div className="flex items-center gap-2 text-sm text-muted-foreground" data-testid="sales-order-locked-notice">
      {order.status === 'INVOICED' || order.status === 'DELIVERED' ? null : <span>{t(isDraft ? 'orders.detail.lockedDraftTitle' : 'orders.detail.lockedTitle')}</span>}
      <InfoHint label={t('orders.detail.lockedAria')}>
        {t(lockedHintKey(order))}
      </InfoHint>
    </div>
  )
}
