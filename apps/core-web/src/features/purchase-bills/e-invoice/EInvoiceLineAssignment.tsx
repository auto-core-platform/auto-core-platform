import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SupplierEInvoiceComparisonLine, SupplierEInvoiceLineReason } from '@/api/supplier-e-invoices'
import type { UnbilledReceiptItem } from '@/api/types'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { formatNumber } from '@/lib/format'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import { parseLineQuantity } from '../bill-line-signs'
import { lineNetAmount } from '../bill-utils'
import type { BillLine, PurchaseTaxCode } from '../types'
import { UNIT_KEYS } from '../unit-keys'
import { fileQuantityIn, usableFileQuantity } from './file-quantity'
import { orderLineUpdates, splitOrderLines, withoutOrderUpdates } from './line-assignment'

const WITHOUT = 'without'

const REASON_KEYS = {
  CONTRADICTION: 'purchaseBills.eInvoice.line.reason.CONTRADICTION',
  NO_PART_NUMBER: 'purchaseBills.eInvoice.line.reason.NO_PART_NUMBER',
  PART_NOT_FOUND: 'purchaseBills.eInvoice.line.reason.PART_NOT_FOUND',
  REFERENCE_NOT_FOUND: 'purchaseBills.eInvoice.line.reason.REFERENCE_NOT_FOUND',
  SEVERAL: 'purchaseBills.eInvoice.line.reason.SEVERAL',
  UNIT: 'purchaseBills.eInvoice.line.reason.UNIT',
} as const satisfies Record<SupplierEInvoiceLineReason, string>

type Props = {
  line: BillLine
  comparison: SupplierEInvoiceComparisonLine | undefined
  /** The units of the file are not known yet, so no order line can be chosen. */
  isLoading: boolean
  items: UnbilledReceiptItem[]
  onChange: (updates: Partial<BillLine>) => void
}

type IsBlocked = (item: UnbilledReceiptItem) => boolean

function OrderLineOptions({ items, isBlocked }: { items: UnbilledReceiptItem[]; isBlocked: IsBlocked }) {
  const { t } = useTranslation('finance')
  return items.map((item) => (
    <option key={item.purchaseOrderItemId} value={item.purchaseOrderItemId} disabled={isBlocked(item)}>
      {t('purchaseBills.eInvoice.line.option', {
        order: item.purchaseOrderNumber,
        name: item.catalogItemName,
        quantity: t('shared.quantityWithUnit', {
          qty: formatNumber(item.quantityPending > 0 ? item.quantityPending : (item.quantityAwaited ?? 0)),
          unit: t(UNIT_KEYS[item.unit] ?? 'shared.unitShort.pcs', { defaultValue: item.unit }),
        }),
      })}
    </option>
  ))
}

/** Every open order line of the supplier, the proposed ones first. */
function OrderLineGroups({
  items,
  comparison,
  isBlocked,
}: Pick<Props, 'items' | 'comparison'> & { isBlocked: IsBlocked }) {
  const { t } = useTranslation('finance')
  const { candidates, others } = splitOrderLines(items, comparison?.candidateItemIds ?? [])
  return (
    <>
      {candidates.length > 0 && (
        <optgroup label={t('purchaseBills.eInvoice.line.candidates')}>
          <OrderLineOptions items={candidates} isBlocked={isBlocked} />
        </optgroup>
      )}
      {others.length > 0 && (
        <optgroup label={t('purchaseBills.eInvoice.line.others')}>
          <OrderLineOptions items={others} isBlocked={isBlocked} />
        </optgroup>
      )}
    </>
  )
}

/** The unit of the file is not ours: only a person can say how many of our units it is. */
function UnitQuantityField({
  comparison,
  value,
  onChange,
}: {
  comparison: SupplierEInvoiceComparisonLine | undefined
  value: string
  onChange: (value: string) => void
}) {
  const { t } = useTranslation('finance')
  const id = useId()
  return (
    <div className="space-y-1">
      {comparison && comparison.fileQuantity !== null && (
        <p className="text-xs text-muted-foreground">
          {t('purchaseBills.eInvoice.line.unitFile', {
            quantity: formatNumber(Number(comparison.fileQuantity), { maximumFractionDigits: 4 }),
            unit: comparison.fileUnitCode ?? '',
          })}
        </p>
      )}
      <Label htmlFor={id} className={REQUIRED_LABEL_CLASS}>
        {t('purchaseBills.eInvoice.line.unitQuantity')}
      </Label>
      <Input
        id={id}
        type="text"
        inputMode="decimal"
        aria-required
        className="min-h-11"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  )
}

function lineReason(line: BillLine, comparison: Props['comparison']): SupplierEInvoiceLineReason | null {
  const reason = comparison?.reason ?? null
  if (line.assignmentOpen) return reason
  // A settled line keeps only the hint that the file gave no number to search with.
  return reason === 'NO_PART_NUMBER' && !line.purchaseOrderItemId ? reason : null
}

/** Choosing an order line. Where the unit of the file does not fit it, a person gives the quantity first. */
function useOrderLineChoice({ line, comparison, isLoading, items, onChange }: Props) {
  const [quantityText, setQuantityText] = useState('')
  // Set when an order line was picked whose unit does not fit; it is linked only with a quantity.
  const [isAsked, setIsAsked] = useState(false)
  const typed = parseLineQuantity(quantityText)
  const quantity = typed && typed > 0 ? typed : null
  const isUnitOpen = !isLoading && (comparison?.reason === 'UNIT' || usableFileQuantity(comparison) === null)
  const needsQuantity = isAsked || (Boolean(line.assignmentOpen) && isUnitOpen)

  // The quantity of the line was typed for an order line in another unit; it counts only there.
  const linked = items.find((entry) => entry.purchaseOrderItemId === line.purchaseOrderItemId)
  const isTypedForUnit = linked !== undefined && fileQuantityIn(comparison, linked.unit) === null

  /** Undefined keeps the quantity of the line, null means it is still missing. */
  const quantityFor = (item: UnbilledReceiptItem): number | null | undefined => {
    const fromFile = fileQuantityIn(comparison, item.unit)
    if (fromFile === null) return quantity
    return isTypedForUnit ? fromFile : undefined
  }

  const spreadOver = (next: number | null | undefined) =>
    next ? { net: comparison ? Number(comparison.fileNetAmount) : lineNetAmount(line), quantity: next } : undefined

  const settle = (updates: Partial<BillLine>) => {
    setQuantityText('')
    setIsAsked(false)
    onChange(updates)
  }

  const choose = (value: string) => {
    if (value === WITHOUT) {
      return settle(withoutOrderUpdates(spreadOver(isTypedForUnit ? usableFileQuantity(comparison) : null)))
    }
    const item = items.find((entry) => entry.purchaseOrderItemId === value)
    if (!item || isLoading) return
    const next = quantityFor(item)
    if (next === null) return setIsAsked(true)
    settle(orderLineUpdates(item, spreadOver(next)))
  }

  const isBlocked: IsBlocked = (item) => isLoading || (needsQuantity && quantityFor(item) === null)
  return { quantityText, setQuantityText, isAsked, needsQuantity, isBlocked, choose }
}

/** AUT-4302: which order line a line of the file belongs to. Nothing is chosen in advance. */
export function EInvoiceLineAssignment(props: Props) {
  const { line, comparison, items } = props
  const { t } = useTranslation('finance')
  const id = useId()
  const choice = useOrderLineChoice(props)
  // Settled lines get their options on demand: a collective bill has hundreds of lines and of order lines.
  const [expanded, setExpanded] = useState(false)
  const reason = choice.isAsked ? 'UNIT' : lineReason(line, comparison)
  const current = line.purchaseOrderItemId ?? (line.assignmentOpen ? '' : WITHOUT)
  const showOptions = expanded || Boolean(line.assignmentOpen)
  const isListed = showOptions && items.some((item) => item.purchaseOrderItemId === line.purchaseOrderItemId)

  return (
    <div className="space-y-1" data-testid="e-invoice-line-assignment">
      {choice.needsQuantity && (
        <UnitQuantityField comparison={comparison} value={choice.quantityText} onChange={choice.setQuantityText} />
      )}
      <select
        className={`${mobileNativeSelectClass} min-h-11 aria-[invalid=true]:border-destructive`}
        aria-label={`${t('purchaseBills.eInvoice.line.label')}: ${line.description}`}
        aria-required
        aria-invalid={line.assignmentOpen ? true : undefined}
        aria-describedby={reason ? `${id}-reason` : undefined}
        value={current}
        onFocus={() => setExpanded(true)}
        onPointerDown={() => setExpanded(true)}
        onChange={(event) => choice.choose(event.target.value)}
      >
        {line.assignmentOpen && (
          <option value="" disabled>
            {t('purchaseBills.eInvoice.line.choose')}
          </option>
        )}
        <option value={WITHOUT}>{t('purchaseBills.eInvoice.line.without')}</option>
        {line.purchaseOrderItemId && !isListed && (
          <option value={line.purchaseOrderItemId}>{line.receiptNumber ?? line.description}</option>
        )}
        {showOptions && <OrderLineGroups items={items} comparison={comparison} isBlocked={choice.isBlocked} />}
      </select>
      {reason && (
        <p id={`${id}-reason`} className="text-xs font-medium text-warning" data-testid="e-invoice-line-reason">
          {t(REASON_KEYS[reason])}
        </p>
      )}
    </div>
  )
}

const TAX_CODE_KEYS = {
  DOMESTIC: 'purchaseBills.taxCode.DOMESTIC',
  INTRA_COMMUNITY: 'purchaseBills.taxCode.INTRA_COMMUNITY',
  REVERSE_CHARGE: 'purchaseBills.taxCode.REVERSE_CHARGE',
  THIRD_COUNTRY: 'purchaseBills.taxCode.THIRD_COUNTRY',
} as const satisfies Record<PurchaseTaxCode, string>

/** The tax of the file is not the one we expect from this supplier. */
export function EInvoiceTaxNote({ tax }: { tax: SupplierEInvoiceComparisonLine['tax'] | undefined }) {
  const { t } = useTranslation('finance')
  if (!tax) return null
  const text = (code: PurchaseTaxCode, rate: string) => `${t(TAX_CODE_KEYS[code])} ${formatNumber(Number(rate))} %`
  return (
    <p className="mt-1 text-xs font-medium text-warning" data-testid="e-invoice-tax-note">
      {t('purchaseBills.eInvoice.line.tax', {
        file: text(tax.fileCode, tax.fileRate),
        expected: text(tax.expectedCode, tax.expectedRate),
      })}
    </p>
  )
}
