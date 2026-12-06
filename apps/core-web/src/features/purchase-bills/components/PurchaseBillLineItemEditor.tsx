import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Command,
  CommandGroup,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import {
  createPurchaseBillQuickCostActions,
  quickCostKeyOf,
  type PurchaseBillQuickCostKey,
} from '@/features/actions/purchase-bill-actions'
import { useActionParamDispatch } from '@/features/actions/use-action-dialog-param'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { formatCurrency } from '@/lib/utils'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { parseNumber, purchaseCostOf } from '../bill-utils'
import type { PurchaseBillFormModel } from '../form-model'

export function PurchaseBillLineItemEditor({ form }: { form: PurchaseBillFormModel }) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const quickCostActions = useMemo(() => createPurchaseBillQuickCostActions(t), [t])
  const { addFreeTextLine, vendorId } = form
  const addQuickCost = useCallback(
    (key: PurchaseBillQuickCostKey) => addFreeTextLine(t(`purchaseBills.form.quickCost.${key}`)),
    [addFreeTextLine, t],
  )
  const dispatchActionParam = useCallback(
    (actionId: string) => {
      const key = quickCostKeyOf(actionId)
      if (!key) return false
      if (vendorId) addQuickCost(key)
      else toast.error(t('purchaseBills.form.selectVendorFirst'))
      return true
    },
    [addQuickCost, t, vendorId],
  )
  useActionParamDispatch(dispatchActionParam)
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])

  const itemInputRef = useRef<HTMLInputElement | null>(null)
  const qtyInputRef = useRef<HTMLInputElement | null>(null)
  const quickEntryRef = useRef<HTMLDivElement | null>(null)

  const suggestionsOpen = form.showSuggestions && Boolean(form.debouncedSearchQuery)
  useEffect(() => {
    // Phones: keep the (upward) list clear of the header and the bottom nav.
    if (suggestionsOpen) quickEntryRef.current?.scrollIntoView({ block: 'center' })
  }, [suggestionsOpen])

  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      if (!quickEntryRef.current?.contains(event.target as Node)) {
        form.setShowSuggestions(false)
      }
    }
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        form.setShowSuggestions(false)
      }
    }
    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleEscape)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleEscape)
    }
  }, [form])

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
            {form.showSuggestions && form.debouncedSearchQuery && (
              <div className="absolute left-0 right-0 top-full z-[5] mt-1 rounded-md border bg-popover shadow-md max-sm:bottom-full max-sm:top-auto max-sm:mb-1 max-sm:mt-0">
                <Command shouldFilter={false}>
                  <CommandList className="max-h-64">
                    {form.freeTextCandidate && (
                      <>
                        <div className="px-2 py-1.5 text-xs text-muted-foreground">
                          {t('purchaseBills.form.noMatchingItems')}
                        </div>
                        <CommandGroup>
                          <CommandItem
                            value="free-text-line"
                            className="max-sm:min-h-11"
                            onSelect={() => form.addFreeTextLine(form.freeTextCandidate ?? '')}
                          >
                            {t('purchaseBills.form.addFreeLine', { text: form.freeTextCandidate })}
                          </CommandItem>
                        </CommandGroup>
                      </>
                    )}
                    {form.filteredInventory.length > 0 && (
                      <CommandGroup heading={t('purchaseOrders.detail.partsGroup')}>
                        {form.filteredInventory.map((item) => (
                          <CommandItem
                            key={item.id}
                            onSelect={() => {
                              form.stagePart(item)
                              requestAnimationFrame(() => {
                                qtyInputRef.current?.focus()
                                qtyInputRef.current?.select()
                              })
                            }}
                          >
                            <div className="flex w-full items-center justify-between gap-2">
                              <div className="min-w-0">
                                <div className="text-xs font-medium">{item.sku}</div>
                                <div className="truncate text-xs text-muted-foreground">{item.name}</div>
                              </div>
                              <div className="shrink-0 text-right text-xs text-muted-foreground">
                                <div>
                                  {purchaseCostOf(item) > 0
                                    ? t('purchaseBills.form.suggestionCost', {
                                        amount: formatCurrency(purchaseCostOf(item)),
                                      })
                                    : t('purchaseBills.form.suggestionCostUnknown')}
                                </div>
                                <div>{t('shared.stock', { count: item.quantity_available })}</div>
                              </div>
                            </div>
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    )}
                  </CommandList>
                </Command>
              </div>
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
        <div className="mt-2 flex flex-wrap gap-2">
          {quickCostActions.map((action) => (
            <RegistryActionButton
              key={action.id}
              action={action}
              record={{ hasVendor: Boolean(form.vendorId) }}
              runContext={{ addQuickCost }}
              access={access}
              showIcon={false}
              className="h-8 text-xs max-sm:min-h-11"
            />
          ))}
        </div>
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
                  <TableCell className="text-right font-medium">{formatCurrency(lineTotal)}</TableCell>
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
