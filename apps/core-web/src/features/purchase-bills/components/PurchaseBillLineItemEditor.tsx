import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { PurchaseBillQuickCostButtons } from './PurchaseBillQuickCostButtons'
import { PurchaseBillSuggestionList } from './PurchaseBillSuggestionList'
import { useQuickEntryDismiss } from '../hooks/useQuickEntryDismiss'
import { formatCurrency } from '@/lib/utils'
import { formatNumber } from '@/lib/format'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { getBillLineLimitError, parseNumber } from '../bill-utils'
import { PurchaseBillPriceDeviation } from './PurchaseBillPriceDeviation'
import type { PurchaseBillFormModel } from '../form-model'

export function PurchaseBillLineItemEditor({ form }: { form: PurchaseBillFormModel }) {
  const { t } = useTranslation('finance')
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])

  const itemInputRef = useRef<HTMLInputElement | null>(null)
  const qtyInputRef = useRef<HTMLInputElement | null>(null)
  const quickEntryRef = useRef<HTMLDivElement | null>(null)

  const suggestionsOpen = form.showSuggestions && Boolean(form.debouncedSearchQuery)
  useQuickEntryDismiss(form, quickEntryRef, suggestionsOpen)

  return (
    <div className="space-y-3">
      <div ref={quickEntryRef} className="border rounded-xl bg-muted/40 px-3 py-2">
        <div className="grid grid-cols-[1fr_70px_auto] gap-2 max-sm:grid-cols-[1fr_auto] max-sm:[&_button]:min-h-11 max-sm:[&_input]:min-h-11">
          <div className="relative max-sm:col-span-2">
            <Input
              ref={itemInputRef}
              disabled={!form.vendorId}
              value={form.searchQuery}
              onChange={(event) => {
                if (form.stagedItem) {
                  form.setStagedItem(null)
                }
                form.setSearchQuery(event.target.value)
                form.setShowSuggestions(true)
              }}
              onFocus={() => form.setShowSuggestions(true)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return
                event.preventDefault()
                if (form.freeTextCandidate) form.addFreeTextLine(form.freeTextCandidate)
              }}
              placeholder={
                form.vendorId
                  ? t('purchaseBills.form.searchPartsPlaceholder')
                  : t('purchaseBills.form.selectVendorFirst')
              }
              className="h-8 text-xs"
            />
            {suggestionsOpen && (
              <PurchaseBillSuggestionList
                form={form}
                onStaged={() => {
                  requestAnimationFrame(() => {
                    qtyInputRef.current?.focus()
                    qtyInputRef.current?.select()
                  })
                }}
              />
            )}
          </div>
          <Input
            ref={qtyInputRef}
            value={form.newQty}
            onChange={(event) => form.setNewQty(event.target.value)}
            placeholder={t('purchaseOrders.detail.qtyPlaceholder')}
            className="h-8 text-xs text-right"
            disabled={!form.stagedItem}
          />
          <Button
            type="button"
            size="sm"
            className="h-8 px-3 text-xs"
            onClick={() => {
              if (form.confirmAddItem()) {
                requestAnimationFrame(() => {
                  itemInputRef.current?.focus()
                })
              }
            }}
            disabled={!form.stagedItem}
          >
            {t('purchaseOrders.detail.addButton')}
          </Button>
        </div>
        <PurchaseBillQuickCostButtons form={form} />
      </div>

      <div className="border rounded-md">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-[48px]">#</TableHead>
              <TableHead className="w-[38%]">{t('columns.description')}</TableHead>
              <TableHead className="w-[90px]">{t('columns.qty')}</TableHead>
              <TableHead className="w-[110px]">{t('columns.unitCost')}</TableHead>
              <TableHead className="w-[90px]">{t('columns.taxPercent')}</TableHead>
              <TableHead className="text-right">{t('columns.lineTotal')}</TableHead>
              <TableHead className="w-[48px]" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {form.lines.map((line, index) => {
              const lineNet = line.quantity * line.unitCost
              const lineTax = lineNet * (line.taxRate / 100)
              const lineTotal = lineNet + lineTax
              const limitError = getBillLineLimitError(line)
              return (
                <TableRow key={line.tempId}>
                  <TableCell className="text-muted-foreground">{index + 1}</TableCell>
                  <TableCell>
                    <div className="space-y-1">
                      <Input
                        value={line.description}
                        onChange={(event) =>
                          form.updateLine(line.tempId, { description: event.target.value })
                        }
                      />
                      {line.source === 'receipt' && line.receiptNumber && (
                        <Badge variant="outline">
                          {t('purchaseBills.form.importedFrom', { number: line.receiptNumber })}
                        </Badge>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    <Input
                      type="number"
                      value={line.quantity}
                      onChange={(event) =>
                        form.updateLine(line.tempId, { quantity: parseNumber(event.target.value) })
                      }
                    />
                  </TableCell>
                  <TableCell>
                    <Input
                      type="number"
                      value={line.unitCost > 0 || line.source !== 'manual' ? line.unitCost : ''}
                      required={line.source === 'manual'}
                      aria-invalid={line.source === 'manual' && !(line.unitCost > 0)}
                      aria-label={t('columns.unitCost')}
                      className="aria-[invalid=true]:border-destructive aria-[invalid=true]:focus-visible:ring-destructive"
                      onChange={(event) =>
                        form.updateLine(line.tempId, { unitCost: parseNumber(event.target.value) })
                      }
                    />
                    <PurchaseBillPriceDeviation line={line} />
                  </TableCell>
                  <TableCell>
                    <Input
                      type="number"
                      value={line.taxRate}
                      onChange={(event) =>
                        form.updateLine(line.tempId, { taxRate: parseNumber(event.target.value) })
                      }
                    />
                  </TableCell>
                  <TableCell className="text-right font-medium">
                    {formatCurrency(lineTotal)}
                    {limitError && (
                      <p role="alert" className="text-xs font-normal text-destructive">
                        {t(`purchaseBills.form.lineLimit.${limitError.key}`, {
                          max: formatNumber(limitError.max),
                        })}
                      </p>
                    )}
                  </TableCell>
                  <TableCell>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={t('purchaseInvoices.create.removeLineAria', { index: index + 1 })}
                      onClick={() => void form.removeLine(line.tempId)}
                    >
                      <Trash2 className="h-4 w-4 text-destructive opacity-60 hover:opacity-100" />
                    </Button>
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}
