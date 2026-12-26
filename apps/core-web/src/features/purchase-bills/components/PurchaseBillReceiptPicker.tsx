import { useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { ReceiptText } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { formatCurrency } from '@/lib/utils'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { receiptQuantityUnit, summarizeReceiptInBill } from '../bill-utils'
import type { PurchaseBillFormModel } from '../form-model'
import { awaitedOnly } from '../hooks/usePurchaseBillForm'
import type { ReceiptSummary } from '../types'

const UNIT_KEYS: Record<string, string> = {
  pcs: 'shared.unitShort.pcs',
  l: 'shared.unitShort.l',
  m: 'shared.unitShort.m',
  kg: 'shared.unitShort.kg',
  set: 'shared.unitShort.set',
}

/** AUT-4595: the delivery notes to match against the supplier's bill, and whether a cost is still an estimate. */
function ReceiptMarks({ receipt }: { receipt: ReceiptSummary }) {
  const { t } = useTranslation('finance')
  const notes = receipt.deliveryNoteNumbers.join(', ')
  return (
    <>
      {notes ? (
        <span className="break-words text-xs text-muted-foreground">
          {t('purchaseBills.form.receiptDeliveryNotes', { numbers: notes })}
        </span>
      ) : null}
      {receipt.priceEstimated ? (
        <span className="text-xs text-warning">{t('purchaseBills.form.receiptPriceEstimated')}</span>
      ) : null}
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
          <Input data-list-filter
            value={form.receiptFilter}
            onChange={(event) => form.setReceiptFilter(event.target.value)}
            placeholder={t('purchaseBills.form.filterReceipts')}
          />

          {form.filteredReceiptSummaries.map((receipt) => {
            const isChecked = form.selectedReceiptIds.includes(receipt.id)
            const inBill = isChecked ? summarizeReceiptInBill(form.lines, receipt.id, unitByItemId) : null
            const canAddAwaited = isChecked && receipt.lineCount > 0 && Boolean(receipt.awaitedLineCount)
            return (
              <div key={receipt.id} className="space-y-1">
              <label
                className="flex items-center justify-between gap-3 rounded-md border bg-card px-3 py-2 cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <Checkbox
                    checked={isChecked}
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
              {canAddAwaited && (
                <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3 text-sm">
                  <Checkbox
                    checked={awaitedOnly(form.unbilledItems, receipt.id).every((item) =>
                      form.lines.some((line) => line.purchaseOrderItemId === item.purchaseOrderItemId),
                    )}
                    onCheckedChange={(checked) => form.toggleAwaitedLines(receipt.id, Boolean(checked))}
                  />
                  {t('purchaseBills.differences.addAwaited', { count: receipt.awaitedLineCount })}
                </label>
              )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
