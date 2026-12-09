import { Plus, Search, Trash2 } from "lucide-react"
import { useTranslation } from 'react-i18next'

import type { InvoiceEditorItem } from "@/hooks/useInvoiceEditor"
import {
  invoiceLineErrors,
  invoiceTaxRateInvalid,
  invoiceTaxRateOptions,
  invoiceTotalIsNegative,
} from "@/lib/invoice-line-validation"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { mobileNativeSelectClass } from "@/lib/mobile-field-text"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"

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

  return (
    <div className="mb-12">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-[50px]"></TableHead>
            <TableHead className="w-[40%]">{t('invoiceEditor.lineItemsTable.description')}</TableHead>
            <TableHead className="w-[100px]">{t('invoiceEditor.lineItemsTable.qty')}</TableHead>
            <TableHead className="w-[120px]">{t('invoiceEditor.lineItemsTable.price')}</TableHead>
            <TableHead className="w-[100px]">{t('invoiceEditor.lineItemsTable.tax')}</TableHead>
            <TableHead className="text-right">{t('invoiceEditor.lineItemsTable.total')}</TableHead>
            <TableHead className="w-[50px]"></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((item, index) => {
            const errors = invoiceLineErrors(item)
            return (
            <TableRow key={item.tempId}>
              <TableCell className="text-center text-muted-foreground">
                {index + 1}
              </TableCell>
              <TableCell>
                <div className="relative">
                  <Input
                    value={item.description}
                    onChange={(e) => onUpdateItem(index, { description: e.target.value })}
                    placeholder={t('invoiceEditor.lineItemsTable.descriptionPlaceholder')}
                    className="pr-10"
                    aria-invalid={errors.description || undefined}
                    aria-describedby={errors.description ? `line-${index}-description-error` : undefined}
                  />
                  <Button
                    variant="ghost"
                    size="icon"
                    className="absolute right-0 top-0 h-full text-muted-foreground hover:text-foreground"
                    aria-label={t('invoiceEditor.lineItemsTable.searchPartAria', { index: index + 1 })}
                    onClick={() => onOpenPartSearch(index)}
                  >
                    <Search className="h-4 w-4" />
                  </Button>
                </div>
                {errors.description && (
                  <p id={`line-${index}-description-error`} role="alert" className="mt-1 text-xs text-destructive">
                    {t('invoiceEditor.lineItemsTable.errors.description')}
                  </p>
                )}
              </TableCell>
              <TableCell>
                <Input
                  type="number"
                  min="0"
                  value={item.quantity}
                  onChange={(e) => onUpdateItem(index, { quantity: parseFloat(e.target.value) || 0 })}
                  aria-invalid={errors.quantity || undefined}
                  aria-describedby={errors.quantity ? `line-${index}-quantity-error` : undefined}
                />
                {errors.quantity && (
                  <p id={`line-${index}-quantity-error`} role="alert" className="mt-1 text-xs text-destructive">
                    {t('invoiceEditor.lineItemsTable.errors.quantity')}
                  </p>
                )}
              </TableCell>
              <TableCell>
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  value={item.unit_price}
                  onChange={(e) => onUpdateItem(index, { unit_price: parseFloat(e.target.value) || 0 })}
                />
              </TableCell>
              <TableCell>
                <select
                  className={`${mobileNativeSelectClass} min-h-11 min-w-[6rem]`}
                  aria-label={t('invoiceEditor.lineItemsTable.taxAria', { index: index + 1 })}
                  value={item.tax_rate}
                  onChange={(e) => onUpdateItem(index, { tax_rate: Number(e.target.value) })}
                  aria-invalid={invoiceTaxRateInvalid(item.tax_rate, allowedTaxRates) || undefined}
                  aria-describedby={invoiceTaxRateInvalid(item.tax_rate, allowedTaxRates) ? `line-${index}-tax-error` : undefined}
                >
                  {invoiceTaxRateOptions(item.tax_rate, allowedTaxRates).map((rate) => (
                    <option key={rate} value={rate} disabled={invoiceTaxRateInvalid(rate, allowedTaxRates)}>
                      {rate} %
                    </option>
                  ))}
                </select>
                {invoiceTaxRateInvalid(item.tax_rate, allowedTaxRates) && (
                  <p id={`line-${index}-tax-error`} role="alert" className="mt-1 text-xs text-destructive">
                    {t('invoiceEditor.lineItemsTable.errors.taxRate')}
                  </p>
                )}
              </TableCell>
              <TableCell className="text-right font-medium">
                €{((item.quantity * item.unit_price) * (1 + item.tax_rate / 100)).toFixed(2)}
              </TableCell>
              <TableCell>
                <Button variant="ghost" size="icon" aria-label={t('invoiceEditor.lineItemsTable.removeLineAria', { index: index + 1 })} onClick={() => onRemoveItem(index)}>
                  <Trash2 className="h-4 w-4 text-destructive opacity-50 hover:opacity-100" />
                </Button>
              </TableCell>
            </TableRow>
            )
          })}
        </TableBody>
      </Table>

      {invoiceTotalIsNegative(items) && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {t('invoiceEditor.lineItemsTable.errors.totalNegative')}
        </p>
      )}

      <Button variant="outline" className="mt-4" onClick={onAddItem}>
        <Plus className="mr-2 h-4 w-4" /> {t('invoiceEditor.lineItemsTable.addLine')}
      </Button>
    </div>
  )
}
