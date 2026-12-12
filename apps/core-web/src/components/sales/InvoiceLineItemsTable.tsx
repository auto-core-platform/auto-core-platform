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
import { mobileNativeSelectClass } from "@/lib/mobile-field-text"
import { cn, formatCurrency } from "@/lib/utils"

/** Three columns on a narrow container (card per line), one row of seven at 42rem and up. */
const ROW_GRID =
  'grid grid-cols-3 gap-x-3 @2xl:grid-cols-[2rem_minmax(0,1fr)_6rem_8rem_6rem_7rem_2.75rem]'

/** Visible above the field in the card layout; the column header names it in the table layout. */
function FieldLabel({ htmlFor, children }: { htmlFor: string; children: React.ReactNode }) {
  return (
    <label htmlFor={htmlFor} className="mb-1 block text-xs font-medium text-muted-foreground @2xl:sr-only">
      {children}
    </label>
  )
}

interface InvoiceLineItemsTableProps {
  items: InvoiceEditorItem[]
  allowedTaxRates: readonly number[]
  onUpdateItem: (index: number, changes: Partial<InvoiceEditorItem>) => void
  onRemoveItem: (index: number) => void
  onOpenPartSearch: (index: number) => void
  onAddItem: () => void
}

export function InvoiceLineItemsTable({
  items,
  allowedTaxRates,
  onUpdateItem,
  onRemoveItem,
  onOpenPartSearch,
  onAddItem,
}: InvoiceLineItemsTableProps) {
  const { t } = useTranslation('sales')
  const isLastLine = items.length <= 1

  return (
    <div className="mb-12">
      <div role="table" aria-label={t('invoiceEditor.lineItemsTable.tableAria')}>
        <div role="row" className={cn(ROW_GRID, 'hidden border-b py-2 text-sm font-medium text-muted-foreground @2xl:grid')}>
          <span role="columnheader" className="text-center">#</span>
          <span role="columnheader">{t('invoiceEditor.lineItemsTable.description')}</span>
          <span role="columnheader">{t('invoiceEditor.lineItemsTable.qty')}</span>
          <span role="columnheader">{t('invoiceEditor.lineItemsTable.price')}</span>
          <span role="columnheader">{t('invoiceEditor.lineItemsTable.tax')}</span>
          <span role="columnheader" className="text-right">{t('invoiceEditor.lineItemsTable.total')}</span>
          <span role="columnheader" aria-hidden="true" />
        </div>
        {items.map((item, index) => {
          const errors = invoiceLineErrors(item)
          const id = `line-${index}`
          return (
            <div
              key={item.tempId}
              role="row"
              className={cn(ROW_GRID, 'items-start gap-y-3 border-b py-4 @2xl:items-center @2xl:gap-y-0 @2xl:py-2')}
            >
              <span role="cell" className="col-span-2 row-start-1 text-sm font-medium text-muted-foreground @2xl:col-span-1 @2xl:row-start-auto @2xl:text-center @2xl:font-normal">
                {index + 1}
              </span>
              <div role="cell" className="col-span-3 min-w-0 @2xl:col-span-1">
                <FieldLabel htmlFor={`${id}-description`}>{t('invoiceEditor.lineItemsTable.description')}</FieldLabel>
                <div className="relative">
                  <Input
                    id={`${id}-description`}
                    value={item.description}
                    onChange={(e) => onUpdateItem(index, { description: e.target.value })}
                    placeholder={t('invoiceEditor.lineItemsTable.descriptionPlaceholder')}
                    className="min-h-11 pr-12"
                    aria-invalid={errors.description || undefined}
                    aria-describedby={errors.description ? `${id}-description-error` : undefined}
                  />
                  <Button
                    variant="ghost"
                    size="icon"
                    className="absolute right-0 top-0 h-full min-h-11 min-w-11 text-muted-foreground hover:text-foreground"
                    aria-label={t('invoiceEditor.lineItemsTable.searchPartAria', { index: index + 1 })}
                    onClick={() => onOpenPartSearch(index)}
                  >
                    <Search className="h-4 w-4" />
                  </Button>
                </div>
                {item.sku ? (
                  <p className="mt-1 text-xs text-muted-foreground" data-testid={`invoice-line-sku-${index}`}>
                    {item.sku}
                  </p>
                ) : null}
                {errors.description && (
                  <p id={`${id}-description-error`} role="alert" className="mt-1 text-xs text-destructive">
                    {t('invoiceEditor.lineItemsTable.errors.description')}
                  </p>
                )}
              </div>
              <div role="cell" className="min-w-0">
                <FieldLabel htmlFor={`${id}-quantity`}>{t('invoiceEditor.lineItemsTable.qty')}</FieldLabel>
                <Input
                  id={`${id}-quantity`}
                  className="min-h-11"
                  type="number"
                  min="0"
                  value={item.quantity}
                  onChange={(e) => onUpdateItem(index, { quantity: parseFloat(e.target.value) || 0 })}
                  aria-invalid={errors.quantity || undefined}
                  aria-describedby={errors.quantity ? `${id}-quantity-error` : undefined}
                />
                {errors.quantity && (
                  <p id={`${id}-quantity-error`} role="alert" className="mt-1 text-xs text-destructive">
                    {t('invoiceEditor.lineItemsTable.errors.quantity')}
                  </p>
                )}
              </div>
              <div role="cell" className="min-w-0">
                <FieldLabel htmlFor={`${id}-price`}>{t('invoiceEditor.lineItemsTable.price')}</FieldLabel>
                <Input
                  id={`${id}-price`}
                  className="min-h-11"
                  type="number"
                  min="0"
                  step="0.01"
                  value={item.unit_price}
                  onChange={(e) => onUpdateItem(index, { unit_price: parseFloat(e.target.value) || 0 })}
                />
              </div>
              <div role="cell" className="min-w-0">
                <FieldLabel htmlFor={`${id}-tax`}>{t('invoiceEditor.lineItemsTable.tax')}</FieldLabel>
                <select
                  id={`${id}-tax`}
                  className={`${mobileNativeSelectClass} min-h-11 min-w-[6rem]`}
                  value={item.tax_rate}
                  onChange={(e) => onUpdateItem(index, { tax_rate: Number(e.target.value) })}
                  aria-invalid={invoiceTaxRateInvalid(item.tax_rate, allowedTaxRates) || undefined}
                  aria-describedby={invoiceTaxRateInvalid(item.tax_rate, allowedTaxRates) ? `${id}-tax-error` : undefined}
                >
                  {invoiceTaxRateOptions(item.tax_rate, allowedTaxRates).map((rate) => (
                    <option key={rate} value={rate} disabled={invoiceTaxRateInvalid(rate, allowedTaxRates)}>
                      {rate} %
                    </option>
                  ))}
                </select>
                {invoiceTaxRateInvalid(item.tax_rate, allowedTaxRates) && (
                  <p id={`${id}-tax-error`} role="alert" className="mt-1 text-xs text-destructive">
                    {t('invoiceEditor.lineItemsTable.errors.taxRate')}
                  </p>
                )}
              </div>
              <div role="cell" className="col-span-3 text-right font-medium @2xl:col-span-1">
                <span className="mr-2 text-sm font-normal text-muted-foreground @2xl:hidden">
                  {t('invoiceEditor.lineItemsTable.total')}
                </span>
                {formatCurrency(item.quantity * item.unit_price - invoiceEditorLineDiscount(item))}
                {invoiceEditorLineDiscount(item) > 0 && (
                  <div className="text-xs font-normal text-muted-foreground" data-testid={`invoice-line-discount-${index}`}>
                    {t('invoiceEditor.lineItemsTable.discountLine', {
                      value:
                        item.line_discount_type === 'PERCENTAGE'
                          ? `${Number(item.line_discount_value)} %`
                          : formatCurrency(Number(item.line_discount_value)),
                    })}
                  </div>
                )}
              </div>
              <div role="cell" className="col-start-3 row-start-1 justify-self-end @2xl:col-start-auto @2xl:row-start-auto">
                <Button
                  variant="ghost"
                  size="icon"
                  className="min-h-11 min-w-11"
                  aria-label={t('invoiceEditor.lineItemsTable.removeLineAria', { index: index + 1 })}
                  disabled={isLastLine}
                  onClick={() => onRemoveItem(index)}
                >
                  <Trash2 className="h-4 w-4 text-destructive" />
                </Button>
              </div>
            </div>
          )
        })}
      </div>

      {invoiceTotalIsNegative(items) && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {t('invoiceEditor.lineItemsTable.errors.totalNegative')}
        </p>
      )}

      {isLastLine && (
        <p className="mt-3 text-sm text-muted-foreground" data-testid="invoice-last-line-hint">
          {t('invoiceEditor.lineItemsTable.lastLineHint')}
        </p>
      )}

      <Button variant="outline" className="mt-4" onClick={onAddItem}>
        <Plus className="mr-2 h-4 w-4" /> {t('invoiceEditor.lineItemsTable.addLine')}
      </Button>
    </div>
  )
}
