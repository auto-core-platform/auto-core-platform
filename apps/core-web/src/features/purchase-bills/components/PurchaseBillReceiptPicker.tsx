import { useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { ReceiptText } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { DateField } from '@/components/ui/date-field'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { formatDate } from '@/lib/format'
import { cn, formatCurrency } from '@/lib/utils'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { parseDocumentTotal, receiptQuantityUnit, summarizeReceiptInBill } from '../bill-utils'
import type { PurchaseBillFormModel } from '../form-model'
import { awaitedOnly, undatedOnly } from '../hooks/usePurchaseBillForm'
import { usePurchaseBillTakeAllAction } from '../hooks/usePurchaseBillFormActions'
import type { ReceiptSummary } from '../types'

const TAKE_ALL_REASON_ID = 'take-all-deliveries-reason'

const UNIT_KEYS: Record<string, string> = {
  pcs: 'shared.unitShort.pcs',
  l: 'shared.unitShort.l',
  m: 'shared.unitShort.m',
  kg: 'shared.unitShort.kg',
  set: 'shared.unitShort.set',
}

/** A checkbox reached with Tab scrolls clear of the sticky sum. */
const ABOVE_SUM_BAR = 'scroll-mb-[calc(var(--phone-nav-h)+6rem)]'

/** What to match against the supplier's bill: delivery notes and days, and whether a cost is still an estimate. */
function ReceiptMarks({ receipt }: { receipt: ReceiptSummary }) {
  const { t } = useTranslation('finance')
  const notes = receipt.deliveryNoteNumbers.join(', ')
  const dates = receipt.deliveryDates.map((date) => formatDate(date)).join(', ')
  return (
    <>
      {notes ? (
        <span className="break-words text-xs text-muted-foreground">
          {t('purchaseBills.form.receiptDeliveryNotes', { numbers: notes })}
        </span>
      ) : null}
      {dates ? (
        <span className="break-words text-xs text-muted-foreground">
          {t('purchaseBills.form.receiptDeliveryDates', { dates })}
        </span>
      ) : null}
      {receipt.hasUndatedGoods ? (
        <span className="text-xs text-warning">{t('purchaseBills.form.receiptDateUnknown')}</span>
      ) : null}
      {receipt.priceEstimated ? (
        <span className="text-xs text-warning">{t('purchaseBills.form.receiptPriceEstimated')}</span>
      ) : null}
    </>
  )
}

function useTakeAllReason(form: PurchaseBillFormModel): string | null {
  const { t } = useTranslation('finance')
  if (form.isDeliveredUntilInvalid) return t('purchaseBills.form.deliveredUntilInvalid')
  return form.hasOpenDeliveries ? null : t('purchaseBills.form.takeAllDisabled')
}

/** Order number, delivery note and delivery day narrow the entries; "take all" follows them (AUT-4880). */
function ReceiptFilters({ form }: { form: PurchaseBillFormModel }) {
  const { t } = useTranslation('finance')
  const { access, takeAll, record, context } = usePurchaseBillTakeAllAction(form)
  const reason = useTakeAllReason(form)
  return (
    <>
      <div className="flex flex-wrap items-end gap-2">
        <Input data-list-filter
          className="max-sm:min-h-11 sm:min-w-48 sm:flex-1"
          value={form.receiptFilter}
          onChange={(event) => form.setReceiptFilter(event.target.value)}
          placeholder={t('purchaseBills.form.filterReceipts')}
        />
        <div className="w-full space-y-1 sm:w-48">
          <Label htmlFor="bill-delivered-until">{t('purchaseBills.form.deliveredUntil')}</Label>
          <DateField
            id="bill-delivered-until"
            aria-label={t('purchaseBills.form.deliveredUntil')}
            value={form.deliveredUntil}
            onChange={form.setDeliveredUntil}
            onInvalidChange={form.setDeliveredUntilInvalid}
          />
        </div>
      </div>
      <div className="space-y-1">
        <RegistryActionButton
          action={takeAll}
          record={record}
          runContext={context}
          access={access}
          className="max-md:min-h-11"
          aria-describedby={disabledReasonDescribedBy(TAKE_ALL_REASON_ID, reason)}
        />
        <DisabledReason id={TAKE_ALL_REASON_ID} reason={reason} />
      </div>
    </>
  )
}

/** Keeps the bill's sum and its difference to the paper in view while a long list is worked through (AUT-4880). */
function ReceiptSumBar({ form }: { form: PurchaseBillFormModel }) {
  const { t } = useTranslation('finance')
  if (!form.totals) return null
  const difference = form.totalDifference
  return (
    <div
      data-testid="bill-receipt-sum"
      className="sticky bottom-[var(--phone-nav-h)] z-10 flex flex-wrap gap-x-4 gap-y-1 rounded-md border bg-card px-3 py-2 text-sm shadow-lg"
    >
      <span className="font-medium">
        {t('purchaseBills.form.receiptSum', { amount: formatCurrency(form.totals.grandTotal) })}
      </span>
      {difference !== null && (
        <>
          <span>
            {t('purchaseBills.form.receiptDocumentTotal', { amount: formatCurrency(parseDocumentTotal(form.documentTotal)) })}
          </span>
          <span className={cn('font-medium', difference === 0 ? 'text-success' : 'text-destructive')}>
            {t('purchaseBills.form.receiptDifference', { amount: formatCurrency(difference) })}
          </span>
        </>
      )}
    </div>
  )
}

function ExtraLinesCheckbox({ form, items, label, disabled = false, onToggle }: {
  form: PurchaseBillFormModel
  items: ReadonlyArray<{ purchaseOrderItemId: string }>
  label: string
  disabled?: boolean
  onToggle: (checked: boolean) => void
}) {
  if (items.length === 0) return null
  const isChecked = items.every((item) =>
    form.lines.some((line) => line.purchaseOrderItemId === item.purchaseOrderItemId),
  )
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 text-sm">
      <Checkbox
        className={ABOVE_SUM_BAR}
        checked={isChecked}
        disabled={disabled && !isChecked}
        onCheckedChange={(checked) => onToggle(Boolean(checked))}
      />
      {label}
    </label>
  )
}

/** Lines of an order on the bill that were left out: only ordered ones, and beside others those without a delivery day. */
function ReceiptExtraLines({ form, receipt }: { form: PurchaseBillFormModel; receipt: ReceiptSummary }) {
  const { t } = useTranslation('finance')
  const awaited = receipt.lineCount > 0 ? awaitedOnly(form.unbilledItems, receipt.id) : []
  const undated = undatedOnly(form.unbilledItems, receipt.id, form.deliveredUntil)
  const undatedIds = new Set(undated.map((item) => item.purchaseOrderItemId))
  const hasOtherLines = form.lines.some(
    (line) => line.receiptId === receipt.id && !undatedIds.has(line.purchaseOrderItemId ?? ''),
  )
  return (
    <>
      <ExtraLinesCheckbox
        form={form}
        items={awaited}
        label={t('purchaseBills.differences.addAwaited', { count: awaited.length })}
        onToggle={(checked) => form.toggleAwaitedLines(receipt.id, checked)}
      />
      <ExtraLinesCheckbox
        form={form}
        items={hasOtherLines ? undated : []}
        label={t('purchaseBills.form.addUndated', { count: undated.length })}
        disabled={form.isDeliveredUntilInvalid}
        onToggle={(checked) => form.toggleUndatedLines(receipt.id, checked)}
      />
    </>
  )
}

export function PurchaseBillReceiptPicker({ form }: { form: PurchaseBillFormModel }) {
  const { t } = useTranslation('finance')
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])

  const unitByItemId = useMemo(
    () => new Map(form.unbilledItems.map((item) => [item.purchaseOrderItemId, item.unit])),
    [form.unbilledItems],
  )

  function describeReceipt(
    receipt: ReceiptSummary,
    inBill: ReturnType<typeof summarizeReceiptInBill> | null,
  ): string {
    const source = inBill ?? { lineCount: receipt.lineCount, quantity: receipt.pendingQuantity, units: receipt.units }
    const unit = receiptQuantityUnit(source.units)
    const count = source.lineCount
    if (!inBill && count === 0 && receipt.awaitedLineCount) {
      return t('purchaseBills.differences.awaitedOrder', { count: receipt.awaitedLineCount })
    }
    // Mixed units (l + pcs) must not be added up: show the line count only.
    if (unit === null) {
      return inBill
        ? t('purchaseBills.form.receiptInBillMixed', { count })
        : t('shared.lineCountPendingMixed', { count })
    }
    const qty = t('shared.quantityWithUnit', {
      qty: source.quantity,
      unit: t(UNIT_KEYS[unit] ?? 'shared.unitShort.pcs', { defaultValue: unit }),
    })
    return inBill
      ? t('purchaseBills.form.receiptInBill', { count, qty })
      : t('shared.lineCountPending', { count, qty })
  }

  if (!form.vendorId) return null

  return (
    <div className="border rounded-lg p-4 space-y-3 bg-muted/50">
      <div className="flex items-center gap-2 text-sm font-medium">
        <ReceiptText className="h-4 w-4" />
        {form.receiptSummaries.length > 0
          ? t('purchaseBills.form.receiptsFound', { count: form.receiptSummaries.length })
          : t('purchaseBills.form.receiptsNone')}
      </div>

      {form.isUnbilledLoading && (
        <p className="text-sm text-muted-foreground">{t('purchaseBills.form.checkingReceipts')}</p>
      )}

      {!form.isUnbilledLoading && form.receiptSummaries.length > 0 && (
        <div className="space-y-2">
          <ReceiptFilters form={form} />

          {form.filteredReceiptSummaries.map((receipt) => {
            const isChecked = form.selectedReceiptIds.includes(receipt.id)
            const inBill = isChecked ? summarizeReceiptInBill(form.lines, receipt.id, unitByItemId) : null
            // An unreadable day: the offered quantities still belong to the previous one.
            const isBlocked = !isChecked && form.isDeliveredUntilInvalid
            return (
              <div key={receipt.id} className="space-y-1">
              <label
                className="flex items-center justify-between gap-3 rounded-md border bg-card px-3 py-2 cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <Checkbox
                    className={ABOVE_SUM_BAR}
                    checked={isChecked}
                    disabled={isBlocked}
                    aria-describedby={isBlocked ? TAKE_ALL_REASON_ID : undefined}
                    onCheckedChange={(checked) =>
                      form.toggleReceiptSelection(receipt.id, Boolean(checked))
                    }
                  />
                  <div className="flex flex-col">
                    <span className="font-medium">
                      {t('purchaseBills.form.receiptOrder', { number: receipt.number })}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {describeReceipt(receipt, inBill)}
                    </span>
                    <ReceiptMarks receipt={receipt} />
                    {receipt.siteName ? (
                      <span className="text-xs text-muted-foreground">{receipt.siteName}</span>
                    ) : (
                      <Badge variant="outline" className="w-fit">{t('purchaseBills.form.receiptNoSite')}</Badge>
                    )}
                  </div>
                </div>
                <div className="text-sm font-medium">{formatCurrency(inBill ? inBill.amount : receipt.pendingAmount)}</div>
              </label>
              {isChecked && <ReceiptExtraLines form={form} receipt={receipt} />}
              </div>
            )
          })}
          <ReceiptSumBar form={form} />
        </div>
      )}
    </div>
  )
}
