import { PriceNote } from '@/components/parts/PriceNote'
import type * as React from "react"
import { Plus, Search, Trash2 } from "lucide-react"
import { useTranslation } from 'react-i18next'

import { invoiceEditorLineDiscount, type InvoiceEditorItem } from "@/hooks/useInvoiceEditor"
import {
  invoiceLineErrors,
  invoiceTaxRateInvalid,
  invoiceTaxRateOptions,
  invoiceTotalIsNegative,
} from "@/lib/invoice-line-validation"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { InvoiceDiscountField } from "@/components/sales/InvoiceDiscountField"
import { LineDecimalInput } from "@/components/sales/LineDecimalInput"
import { mobileNativeSelectClass } from "@/lib/mobile-field-text"
import { cn, formatCurrency } from "@/lib/utils"

/** Three columns on a narrow container (card per line), one row of eight at 56rem and up. */
const ROW_GRID =
  'grid grid-cols-3 gap-x-3 @4xl:gap-x-2 @4xl:grid-cols-[2rem_minmax(0,1fr)_4.5rem_6.5rem_6rem_9.5rem_6rem_2.75rem]'

/** Visible above the field in the card layout; the column header names it in the table layout. */
function FieldLabel({ htmlFor, children }: { htmlFor: string; children: React.ReactNode }) {
  return (
    <label htmlFor={htmlFor} className="mb-1 block text-xs font-medium text-muted-foreground @4xl:sr-only">
      {children}
    </label>
  )
}

type UpdateItem = (index: number, changes: Partial<InvoiceEditorItem>) => void

interface LineCellProps {
  item: InvoiceEditorItem
  index: number
  id: string
  onUpdateItem: UpdateItem
}

function FieldError({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <p id={id} role="alert" className="mt-1 text-xs text-destructive">
      {children}
    </p>
  )
}

function DescriptionCell({
  item,
  index,
  id,
  onUpdateItem,
  onOpenPartSearch,
  readOnly,
}: LineCellProps & { onOpenPartSearch: (index: number) => void; readOnly: boolean }) {
  const { t } = useTranslation('sales')
  const hasError = invoiceLineErrors(item).description
  return (
    <div role="cell" className="col-span-3 min-w-0 @4xl:col-span-1">
      <FieldLabel htmlFor={`${id}-description`}>{t('invoiceEditor.lineItemsTable.description')}</FieldLabel>
      <div className="relative">
        <Input
          id={`${id}-description`}
          value={item.description}
          onChange={(e) => onUpdateItem(index, { description: e.target.value })}
          placeholder={t('invoiceEditor.lineItemsTable.descriptionPlaceholder')}
          className="min-h-11 pr-12"
          aria-invalid={hasError || undefined}
          aria-describedby={hasError ? `${id}-description-error` : undefined}
        />
        {!readOnly && <Button
          variant="ghost"
          size="icon"
          className="absolute right-0 top-0 h-full min-h-11 min-w-11 text-muted-foreground hover:text-foreground"
          aria-label={t('invoiceEditor.lineItemsTable.searchPartAria', { index: index + 1 })}
          onClick={() => onOpenPartSearch(index)}
        >
          <Search className="h-4 w-4" />
        </Button>}
      </div>
      {item.sku ? (
        <p className="mt-1 text-xs text-muted-foreground" data-testid={`invoice-line-sku-${index}`}>
          {item.sku}
        </p>
      ) : null}
      <PriceNote {...item.price_note} />
      {hasError && <FieldError id={`${id}-description-error`}>{t('invoiceEditor.lineItemsTable.errors.description')}</FieldError>}
    </div>
  )
}

function QuantityCell({ item, index, id, onUpdateItem }: LineCellProps) {
  const { t } = useTranslation('sales')
  const hasError = invoiceLineErrors(item).quantity
  return (
    <div role="cell" className="min-w-0">
      <FieldLabel htmlFor={`${id}-quantity`}>{t('invoiceEditor.lineItemsTable.qty')}</FieldLabel>
      <LineDecimalInput
        id={`${id}-quantity`}
        className="min-h-11"
        kind="qty"
        value={item.quantity}
        onValueChange={(value) => onUpdateItem(index, { quantity: Number(value) })}
        error={hasError ? t('invoiceEditor.lineItemsTable.errors.quantity') : null}
      />
    </div>
  )
}

function PriceCell({ item, index, id, onUpdateItem }: LineCellProps) {
  const { t } = useTranslation('sales')
  return (
    <div role="cell" className="min-w-0">
      <FieldLabel htmlFor={`${id}-price`}>{t('invoiceEditor.lineItemsTable.price')}</FieldLabel>
      <LineDecimalInput
        id={`${id}-price`}
        className="min-h-11"
        kind="price"
        value={item.unit_price}
        onValueChange={(value) => onUpdateItem(index, { unit_price: Number(value) })}
      />
    </div>
  )
}

function TaxCell({ item, index, id, onUpdateItem, allowedTaxRates }: LineCellProps & { allowedTaxRates: readonly number[] }) {
  const { t } = useTranslation('sales')
  const invalid = invoiceTaxRateInvalid(item.tax_rate, allowedTaxRates)
  return (
    <div role="cell" className="min-w-0">
      <FieldLabel htmlFor={`${id}-tax`}>{t('invoiceEditor.lineItemsTable.tax')}</FieldLabel>
      <select
        id={`${id}-tax`}
        className={`${mobileNativeSelectClass} min-h-11 min-w-[6rem]`}
        value={item.tax_rate}
        onChange={(e) => onUpdateItem(index, { tax_rate: Number(e.target.value) })}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? `${id}-tax-error` : undefined}
      >
        {invoiceTaxRateOptions(item.tax_rate, allowedTaxRates).map((rate) => (
          <option key={rate} value={rate} disabled={invoiceTaxRateInvalid(rate, allowedTaxRates)}>
            {rate} %
          </option>
        ))}
      </select>
      {invalid && <FieldError id={`${id}-tax-error`}>{t('invoiceEditor.lineItemsTable.errors.taxRate')}</FieldError>}
    </div>
  )
}

function DiscountCell({ item, index, id, onUpdateItem }: LineCellProps) {
  const { t } = useTranslation('sales')
  return (
    <div role="cell" className="col-span-3 min-w-0 @4xl:col-span-1">
      <FieldLabel htmlFor={`${id}-discount`}>{t('invoiceEditor.lineItemsTable.discount')}</FieldLabel>
      <InvoiceDiscountField
        id={`${id}-discount`}
        type={item.line_discount_type}
        value={item.line_discount_value}
        base={item.quantity * item.unit_price || 0}
        typeLabel={t('invoiceEditor.lineItemsTable.discountTypeAria', { index: index + 1 })}
        valueLabel={t('invoiceEditor.lineItemsTable.discountAria', { index: index + 1 })}
        onChange={({ type, value }) => onUpdateItem(index, { line_discount_type: type, line_discount_value: value })}
      />
    </div>
  )
}

function discountLabel(item: InvoiceEditorItem): string {
  return item.line_discount_type === 'PERCENTAGE'
    ? `${Number(item.line_discount_value)} %`
    : formatCurrency(Number(item.line_discount_value))
}

function TotalCell({ item, index }: { item: InvoiceEditorItem; index: number }) {
  const { t } = useTranslation('sales')
  const discount = invoiceEditorLineDiscount(item)
  return (
    <div role="cell" className="col-span-3 text-right font-medium @4xl:col-span-1">
      <span className="mr-2 text-sm font-normal text-muted-foreground @4xl:hidden">
        {t('invoiceEditor.lineItemsTable.total')}
      </span>
      {formatCurrency((item.quantity * item.unit_price || 0) - discount)}
      {discount > 0 && (
        <div className="text-xs font-normal text-muted-foreground" data-testid={`invoice-line-discount-${index}`}>
          {t('invoiceEditor.lineItemsTable.discountLine', { value: discountLabel(item) })}
        </div>
      )}
    </div>
  )
}

interface InvoiceLineRowProps {
  item: InvoiceEditorItem
  index: number
  allowedTaxRates: readonly number[]
  isLastLine: boolean
  onUpdateItem: UpdateItem
  onRemoveItem: (index: number) => void
  onOpenPartSearch: (index: number) => void
  readOnly: boolean
}

function InvoiceLineRow({ item, index, allowedTaxRates, isLastLine, onUpdateItem, onRemoveItem, onOpenPartSearch, readOnly }: InvoiceLineRowProps) {
  const { t } = useTranslation('sales')
  const cell = { item, index, id: `line-${index}`, onUpdateItem }
  return (
    <div role="row" className={cn(ROW_GRID, 'items-start gap-y-3 border-b py-4 @4xl:items-center @4xl:gap-y-0 @4xl:py-2')}>
      <span role="cell" className="col-span-2 row-start-1 text-sm font-medium text-muted-foreground @4xl:col-span-1 @4xl:row-start-auto @4xl:text-center @4xl:font-normal">
        {index + 1}
      </span>
      <DescriptionCell {...cell} onOpenPartSearch={onOpenPartSearch} readOnly={readOnly} />
      <QuantityCell {...cell} />
      <PriceCell {...cell} />
      <TaxCell {...cell} allowedTaxRates={allowedTaxRates} />
      <DiscountCell {...cell} />
      <TotalCell item={item} index={index} />
      <div role="cell" className="col-start-3 row-start-1 justify-self-end @4xl:col-start-auto @4xl:row-start-auto">
        {!readOnly && <Button
          variant="ghost"
          size="icon"
          className="min-h-11 min-w-11"
          aria-label={t('invoiceEditor.lineItemsTable.removeLineAria', { index: index + 1 })}
          disabled={isLastLine}
          onClick={() => onRemoveItem(index)}
        >
          <Trash2 className="h-4 w-4 text-destructive" />
        </Button>}
      </div>
    </div>
  )
}

interface InvoiceLineItemsTableProps {
  items: InvoiceEditorItem[]
  allowedTaxRates: readonly number[]
  onUpdateItem: (index: number, changes: Partial<InvoiceEditorItem>) => void
  onRemoveItem: (index: number) => void
  onOpenPartSearch: (index: number) => void
  onAddItem: () => void
  /** Shows the lines without remove, part search and add controls (AUT-2380). */
  readOnly?: boolean
}

export function InvoiceLineItemsTable({
  items,
  allowedTaxRates,
  onUpdateItem,
  onRemoveItem,
  onOpenPartSearch,
  onAddItem,
  readOnly = false,
}: InvoiceLineItemsTableProps) {
  const { t } = useTranslation('sales')
  const isLastLine = items.length <= 1

  return (
    <div className="mb-12">
      <div role="table" aria-label={t('invoiceEditor.lineItemsTable.tableAria')}>
        <div role="row" className={cn(ROW_GRID, 'hidden border-b py-2 text-sm font-medium text-muted-foreground @4xl:grid')}>
          <span role="columnheader" className="text-center">#</span>
          <span role="columnheader">{t('invoiceEditor.lineItemsTable.description')}</span>
          <span role="columnheader">{t('invoiceEditor.lineItemsTable.qty')}</span>
          <span role="columnheader">{t('invoiceEditor.lineItemsTable.price')}</span>
          <span role="columnheader">{t('invoiceEditor.lineItemsTable.tax')}</span>
          <span role="columnheader">{t('invoiceEditor.lineItemsTable.discount')}</span>
          <span role="columnheader" className="text-right">{t('invoiceEditor.lineItemsTable.total')}</span>
          <span role="columnheader" aria-hidden="true" />
        </div>
        {items.map((item, index) => (
          <InvoiceLineRow
            key={item.tempId}
            item={item}
            index={index}
            allowedTaxRates={allowedTaxRates}
            isLastLine={isLastLine}
            onUpdateItem={onUpdateItem}
            onRemoveItem={onRemoveItem}
            onOpenPartSearch={onOpenPartSearch}
            readOnly={readOnly}
          />
        ))}
      </div>

      {invoiceTotalIsNegative(items) && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {t('invoiceEditor.lineItemsTable.errors.totalNegative')}
        </p>
      )}

      {isLastLine && !readOnly && (
        <p className="mt-3 text-sm text-muted-foreground" data-testid="invoice-last-line-hint">
          {t('invoiceEditor.lineItemsTable.lastLineHint')}
        </p>
      )}

      {!readOnly && (
        <Button variant="outline" className="mt-4" onClick={onAddItem}>
          <Plus className="mr-2 h-4 w-4" /> {t('invoiceEditor.lineItemsTable.addLine')}
        </Button>
      )}
    </div>
  )
}
