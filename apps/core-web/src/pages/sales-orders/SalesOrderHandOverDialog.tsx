import { useId, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { downloadSalesOrderDocument } from '@/api/sales-order-documents'
import { salesOrderDetailQueryOptions, useHandOverSalesOrder } from '@/api/sales-orders'
import type { SalesOrder } from '@/api/types'
import { CustomerBlockOverrideControl, useCustomerBlockOverrideDraft } from '@/components/customers/CustomerBlockOverrideControl'
import { SubmitButtonPending } from '@/components/data-table/data-table-states'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { translateSalesApiError } from '@/features/sales/sales-api-error-i18n'
import { triggerBlobDownload } from '@/lib/download'
import { getErrorCode } from '@/lib/error-utils'
import { formatDate } from '@/lib/format'
import { formatQuantityLocalized } from '@/lib/format/display'
import { useUnitLabel } from '@/lib/inventory-unit'
import { formatCurrency } from '@/lib/utils'
import { storedTotals } from './sales-order-detail-sections'
import { handOverBlockOf, handOverRefusal } from './sales-order-hand-over'
import type { SalesOrderHandOverStep } from './useSalesOrderHandOver'

const PICKED_UP_BY_MAX = 200

/** The order moved on: there is nothing left to confirm here, the reloaded page shows its new state. */
const CLOSING_CODES = [
  'SALES_ORDER_HAS_INVOICE',
  'SALES_ORDER_ALREADY_DELIVERED',
  'SALES_ORDER_CANCELLED',
  'SALES_ORDER_HANDOVER_NOT_POSSIBLE',
]

/** The delivery note of the booked handover; the handover stays done when only the PDF fails. */
async function downloadDeliveryNote(orderId: string, deliveryNumber: string, failed: string) {
  try {
    triggerBlobDownload(await downloadSalesOrderDocument(orderId, 'delivery-note'), `delivery-note-${deliveryNumber}.pdf`)
  } catch {
    toast.error(failed)
  }
}

/**
 * The order the user confirms and the request that books it. The request names the version shown; a changed order is loaded
 * again and shown, and only a new click sends it.
 */
function useHandOverSubmit(opened: SalesOrder, onClose: () => void) {
  const { t } = useTranslation('sales')
  const queryClient = useQueryClient()
  const handOver = useHandOverSalesOrder()
  const [order, setOrder] = useState(opened)
  const [changed, setChanged] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  // One key per opened dialog: a repeated click after a lost answer books once.
  const [idempotencyKey] = useState(() => crypto.randomUUID())

  const showAgain = async () => {
    const fresh = await queryClient.fetchQuery({ ...salesOrderDetailQueryOptions(order.id), staleTime: 0 })
    if (fresh.handover_offered) {
      setOrder(fresh)
      setChanged(true)
      return
    }
    toast.error(handOverRefusal(fresh))
    onClose()
  }

  const refused = async (error: unknown) => {
    const code = getErrorCode(error) ?? ''
    if (code === 'SALES_ORDER_STALE') return showAgain()
    toast.error(code === 'SALES_ORDER_HAS_INVOICE' ? t('orders.detail.handOver.hasInvoice') : translateSalesApiError(t, error))
    if (CLOSING_CODES.includes(code)) onClose()
  }

  const send = async (input: Omit<Parameters<typeof handOver.mutateAsync>[0], 'orderId' | 'idempotencyKey' | 'expectedUpdatedAt'>) => {
    try {
      const delivery = await handOver.mutateAsync({ ...input, orderId: order.id, idempotencyKey, expectedUpdatedAt: order.updatedAt })
      toast.success(t('orders.detail.handOver.done', { number: delivery.delivery_number }))
      onClose()
      void downloadDeliveryNote(order.id, delivery.delivery_number, t('orders.detail.handOver.printFailed'))
    } catch (error: unknown) {
      await refused(error)
    }
  }

  const submit = async (input: Parameters<typeof send>[0]) => {
    setSubmitting(true)
    setChanged(false)
    try {
      await send(input)
    } catch (error: unknown) {
      // The changed order could not be loaded: nothing here is known to be right any more.
      toast.error(translateSalesApiError(t, error, 'errors.loadFailed'))
      onClose()
    } finally {
      setSubmitting(false)
    }
  }

  return { order, changed, submitting, submit }
}

function HandOverLines({ order, showTotals }: { order: SalesOrder; showTotals: boolean }) {
  const { t, i18n } = useTranslation('sales')
  const unitLabel = useUnitLabel()
  const { summary } = storedTotals(order.items)
  return (
    <div className="space-y-2 text-sm">
      <ul aria-label={t('orders.detail.handOver.lines')} className="divide-y rounded-md border">
        {order.items.map((item) => (
          <li key={item.id} className="flex items-start justify-between gap-3 px-3 py-2">
            <span className="min-w-0 break-words">{item.description}</span>
            <span className="shrink-0 whitespace-nowrap tabular-nums">
              {`${formatQuantityLocalized(item.quantity, i18n.language)} ${item.catalog_item ? unitLabel(item.catalog_item.unit) : ''}`.trim()}
            </span>
          </li>
        ))}
      </ul>
      {showTotals && (
        <dl className="grid grid-cols-[1fr_auto] gap-x-3 px-3 tabular-nums">
          <dt>{t('orders.totals.net')}</dt>
          <dd className="text-right">{formatCurrency(summary.net)}</dd>
          <dt className="font-medium">{t('orders.totals.gross')}</dt>
          <dd className="text-right font-medium">{summary.complete ? formatCurrency(summary.gross) : '–'}</dd>
        </dl>
      )}
    </div>
  )
}

type BlockDraft = ReturnType<typeof useCustomerBlockOverrideDraft>

function BlockControl({ block, draft }: { block: NonNullable<ReturnType<typeof handOverBlockOf>>; draft: BlockDraft }) {
  return (
    <CustomerBlockOverrideControl
      {...block}
      isOwner={draft.isOwner}
      overrideEnabled={draft.overrideEnabled}
      onOverrideEnabledChange={draft.setOverrideEnabled}
      overrideReason={draft.overrideReason}
      onOverrideReasonChange={draft.setOverrideReason}
      idPrefix="sales-order-hand-over-block"
    />
  )
}

/** Mounted only while the dialog is open, so its inputs and its key start new each time. */
function OpenedDialog({ opened, onClose }: { opened: SalesOrder; onClose: () => void }) {
  const { t } = useTranslation('sales')
  const id = useId()
  const [pickedUpBy, setPickedUpBy] = useState('')
  const [onlyInStock, setOnlyInStock] = useState(false)
  const override = useCustomerBlockOverrideDraft()
  const { order, changed, submitting, submit } = useHandOverSubmit(opened, onClose)
  const block = handOverBlockOf(order)
  const blocked = block !== null
  const blockedText = override.isOwner ? t('orders.block.overrideNeeded') : t('orders.detail.handOver.blockedOwnerOnly')
  const blockedReason = override.blocksSubmit(blocked) ? blockedText : null
  const name = pickedUpBy.trim()

  const confirm = () =>
    submit({
      ...(name ? { picked_up_by: name } : {}),
      ...(onlyInStock ? { only_in_stock: true } : {}),
      ...override.payloadFor(blocked),
    })

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !submitting) onClose() }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto" data-testid="sales-order-hand-over-dialog">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <DialogTitle>{t('orders.detail.handOver.title', { orderNumber: order.order_number })}</DialogTitle>
            <InfoHint label={t('orders.detail.handOver.hintLabel')}>{t('orders.detail.handOver.effect')}</InfoHint>
          </div>
        </DialogHeader>
        {changed && (
          <p role="alert" className="text-sm font-medium text-destructive">
            {t('orders.detail.handOver.changed')}
          </p>
        )}
        {/* A part of the order costs less than these amounts, and only the server knows which part. */}
        <HandOverLines order={order} showTotals={!onlyInStock} />
        <p className="text-sm">{t('orders.detail.handOver.date', { date: formatDate(new Date()) })}</p>
        <div className="space-y-2">
          <Label htmlFor={`${id}-name`}>{t('orders.detail.handOver.pickedUpBy')}</Label>
          <Input
            id={`${id}-name`}
            className="max-sm:min-h-11"
            maxLength={PICKED_UP_BY_MAX}
            value={pickedUpBy}
            onChange={(event) => setPickedUpBy(event.target.value)}
          />
        </div>
        <div className="flex min-h-11 items-center gap-2">
          <Checkbox id={`${id}-stock`} checked={onlyInStock} onCheckedChange={(checked) => setOnlyInStock(checked === true)} />
          <Label htmlFor={`${id}-stock`} className="flex min-h-11 items-center font-normal">
            {t('orders.detail.handOver.onlyInStock')}
          </Label>
          <InfoHint label={t('orders.detail.handOver.onlyInStockHintLabel')}>{t('orders.detail.handOver.onlyInStockHint')}</InfoHint>
        </div>
        {block && <BlockControl block={block} draft={override} />}
        <DialogFooter className="gap-2 max-sm:flex-col">
          <Button type="button" variant="outline" className="max-sm:min-h-11" disabled={submitting} onClick={onClose}>
            {t('orders.detail.handOver.back')}
          </Button>
          <div className="flex flex-col gap-1 sm:items-end">
            <SubmitButtonPending
              pending={submitting}
              label={t('orders.detail.handOver.submit')}
              className="max-sm:min-h-11"
              disabled={blockedReason !== null}
              describedBy={disabledReasonDescribedBy(`${id}-reason`, blockedReason)}
              onClick={() => void confirm()}
            />
            <DisabledReason id={`${id}-reason`} reason={blockedReason} />
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** The dialog of "Übergeben" (AUT-4530). It belongs to the page: the handover makes its button go. */
export function SalesOrderHandOverDialog({ handOver: { opened, close } }: { handOver: Pick<SalesOrderHandOverStep, 'opened' | 'close'> }) {
  return opened ? <OpenedDialog opened={opened} onClose={close} /> : null
}
