import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { PurchaseBillTaxCells } from './PurchaseBillTaxCells'
import { PurchaseBillQuickCostButtons } from './PurchaseBillQuickCostButtons'
import { PurchaseBillSuggestionList } from './PurchaseBillSuggestionList'
import { useQuickEntryDismiss } from '../hooks/useQuickEntryDismiss'
import { useSuggestionKeyboard } from '../hooks/useSuggestionKeyboard'
import { formatCurrency } from '@/lib/utils'
import { InfoHint } from '@/components/ui/info-hint'
import { formatNumber } from '@/lib/format'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { getBillLineLimitError, getOverDelivery, isUnitCostRequired, lineNetAmount, parseNumber } from '../bill-utils'
import { PurchaseBillPriceDeviation } from './PurchaseBillPriceDeviation'
import type { PurchaseBillFormModel } from '../form-model'
import { usePurchaseBillLineActions } from '../hooks/usePurchaseBillFormActions'
import { RegistryActionButton, RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { lineRemoveChildId } from '@/features/actions/page-control-actions'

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
  const focusQty = () => {
    requestAnimationFrame(() => {
      qtyInputRef.current?.focus()
      qtyInputRef.current?.select()
    })
  }
  const keyboard = useSuggestionKeyboard(form, suggestionsOpen, focusQty)
  const addStaged = () => {
    if (form.confirmAddItem()) {
      requestAnimationFrame(() => itemInputRef.current?.focus())
    }
  }
  const lineActions = usePurchaseBillLineActions(form, addStaged)

  return (
    <div className="space-y-3">
      <p className="text-sm font-medium after:ml-1 after:text-destructive after:content-['*']">
        {t('purchaseBills.form.linesLabel')}
      </p>
      <div ref={quickEntryRef} className="border rounded-xl bg-muted/40 px-3 py-2">
        <div className="grid grid-cols-[1fr_70px_auto] gap-2 max-sm:grid-cols-[1fr_auto] max-sm:[&_button]:min-h-11 max-sm:[&_input]:min-h-11">
          <div className="relative max-sm:col-span-2">
            <Input
              ref={itemInputRef}
              id="bill-item-search"
              aria-required
              aria-invalid={form.requiredErrors.lines ? true : undefined}
              aria-describedby={form.requiredErrors.lines ? 'bill-lines-error' : undefined}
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
              onKeyDown={keyboard.onKeyDown}
              placeholder={
                form.vendorId
                  ? t('purchaseBills.form.searchPartsPlaceholder')
                  : t('purchaseBills.form.selectVendorFirst')
              }
              className="h-8 text-xs aria-[invalid=true]:border-destructive"
            />
            {suggestionsOpen && (
              <PurchaseBillSuggestionList
                form={form}
                active={keyboard.active}
                onActiveChange={keyboard.setActive}
                onStaged={focusQty}
              />
            )}
          </div>
          <Input
            ref={qtyInputRef}
            value={form.newQty}
            onChange={(event) => form.setNewQty(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              event.preventDefault()
              addStaged()
            }}
            placeholder={t('purchaseOrders.detail.qtyPlaceholder')}
            className="h-8 text-xs text-right"
            disabled={!form.stagedItem}
          />
          <RegistryActionButton
            action={lineActions.addLine}
            record={lineActions.addRecord}
            runContext={lineActions.addContext}
            access={lineActions.access}
            variant="default"
            size="sm"
            showIcon={false}
            className="h-8 px-3 text-xs"
          />
        </div>
        <PurchaseBillQuickCostButtons form={form} />
      </div>
      {form.requiredErrors.lines && (
        <p id="bill-lines-error" role="alert" className="text-sm text-destructive">
          {t(form.requiredErrors.lines)}
        </p>
      )}

      <div className="@container border rounded-md">
        <Table className="@max-3xl:block @max-3xl:[&_tbody]:block">
          <TableHeader className="@max-3xl:hidden">
            <TableRow>
              <TableHead className="w-[48px]">#</TableHead>
              <TableHead className="w-[28%]">{t('columns.description')}</TableHead>
              <TableHead className="w-[90px] min-w-[6rem]">{t('columns.qty')}</TableHead>
              <TableHead className="w-[110px] min-w-[7.5rem]">{t('columns.unitCost')}</TableHead>
              <TableHead className="w-[100px]">{t('columns.taxPercent')}</TableHead>
              <TableHead className="w-[170px]">{t('columns.taxCode')}</TableHead>
              <TableHead className="text-right">{t('columns.netColumn')}</TableHead>
              <TableHead className="w-[48px]" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {form.lines.map((line, index) => {
              const lineNet = lineNetAmount(line)
              const limitError = getBillLineLimitError(line)
              const overDelivery = getOverDelivery(line)
              return (
                <TableRow
                  key={line.tempId}
                  className="@max-3xl:grid @max-3xl:grid-cols-3 @max-3xl:gap-2 @max-3xl:p-3"
                >
                  <TableCell className="text-muted-foreground @max-3xl:hidden">{index + 1}</TableCell>
                  <TableCell className="@max-3xl:col-span-2 @max-3xl:p-0">
                    <div className="space-y-1">
                      <Input
                        className="@max-3xl:min-h-11"
                        value={line.description}
                        maxLength={500}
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
                  <TableCell data-label={t('columns.qty')} className="@max-3xl:p-0 @max-3xl:before:mb-1 @max-3xl:before:block @max-3xl:before:text-xs @max-3xl:before:font-normal @max-3xl:before:text-muted-foreground @max-3xl:before:content-[attr(data-label)]">
                    <Input
                      type="number"
                      aria-label={t('columns.qty')}
                      value={line.quantity}
                      aria-invalid={overDelivery !== null}
                      className="@max-3xl:min-h-11 aria-[invalid=true]:border-destructive aria-[invalid=true]:focus-visible:ring-destructive"
                      onChange={(event) =>
                        form.updateLine(line.tempId, { quantity: parseNumber(event.target.value) })
                      }
                    />
                    {typeof line.maxQuantity === 'number' && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        {t('purchaseBills.form.ofDelivered', { max: formatNumber(line.maxQuantity) })}
                      </p>
                    )}
                    {overDelivery && (
                      <div className="mt-1 flex items-center gap-1 text-xs font-medium text-destructive">
                        <p role="alert" data-testid="over-delivery">
                          {t('purchaseBills.form.overDelivery', {
                            max: formatNumber(overDelivery.max),
                            excess: formatNumber(overDelivery.excess),
                          })}
                        </p>
                        <InfoHint label={t('purchaseBills.form.overDeliveryHintLabel')}>
                          {t('purchaseBills.form.overDeliveryHint')}
                        </InfoHint>
                      </div>
                    )}
                  </TableCell>
                  <TableCell data-label={t('columns.unitCost')} className="@max-3xl:p-0 @max-3xl:before:mb-1 @max-3xl:before:block @max-3xl:before:text-xs @max-3xl:before:font-normal @max-3xl:before:text-muted-foreground @max-3xl:before:content-[attr(data-label)]">
                    <Input
                      type="number"
                      value={line.unitCost > 0 || !isUnitCostRequired(line) ? line.unitCost : ''}
                      required={isUnitCostRequired(line)}
                      aria-invalid={isUnitCostRequired(line) && !(line.unitCost > 0)}
                      aria-label={t('columns.unitCost')}
                      className="@max-3xl:min-h-11 aria-[invalid=true]:border-destructive aria-[invalid=true]:focus-visible:ring-destructive"
                      onChange={(event) =>
                        form.updateLine(line.tempId, { unitCost: parseNumber(event.target.value) })
                      }
                    />
                    <PurchaseBillPriceDeviation line={line} />
                  </TableCell>
                  <PurchaseBillTaxCells
                    line={line}
                    allowedRates={form.taxPolicy.allowedRates}
                    onChange={(updates) => form.updateLine(line.tempId, updates)}
                  />
                  <TableCell
                    data-label={t('columns.netColumn')}
                    className="text-right font-medium @max-3xl:col-span-3 @max-3xl:p-0 @max-3xl:text-base @max-3xl:before:mb-1 @max-3xl:before:block @max-3xl:before:text-xs @max-3xl:before:font-normal @max-3xl:before:text-muted-foreground @max-3xl:before:content-[attr(data-label)]"
                  >
                    {formatCurrency(lineNet)}
                    {limitError && (
                      <p role="alert" className="text-xs font-normal text-destructive">
                        {t(`purchaseBills.form.lineLimit.${limitError.key}`, {
                          max: formatNumber(limitError.max),
                        })}
                      </p>
                    )}
                  </TableCell>
                  <TableCell className="@max-3xl:col-start-3 @max-3xl:row-start-1 @max-3xl:justify-self-end @max-3xl:p-0">
                    <RegistryActionByIdButton
                      definitions={lineActions.removeDefinitions}
                      actionId={lineRemoveChildId(ENTITY_ACTION_IDS.purchaseBillRemoveLine, line.tempId)}
                      record={lineActions.lineRecord}
                      runContext={lineActions.removeContext}
                      access={lineActions.access}
                      variant="ghost"
                      size="icon"
                      label=""
                      icon={Trash2}
                      iconClassName="mr-0 text-destructive opacity-60 hover:opacity-100"
                      className="@max-3xl:size-11"
                      aria-label={t('purchaseInvoices.create.removeLineAria', { index: index + 1 })}
                    />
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
