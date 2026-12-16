import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { motion } from 'framer-motion'
import { CircleDollarSign, Clock3, Package, Receipt, Trash2 } from 'lucide-react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { isStagedLaborLoading, laborStandardHours, type LaborResolveContext, type LaborResolvedHint } from './labor-resolution'
import {
  buildFreeTextDraft,
  buildLaborMetadata,
  mergeLineItem,
  patchLineItem,
  sumLineItems,
  toSafeQuantity,
} from './task-line-item-edits'
import { LineItemLimitError } from './LineItemLimitError'
import {
  exceedsLineItemLimit,
  lineItemLimitErrorId,
  LINE_SUM_TOO_LARGE,
  type LineItemLimitField,
  type LineItemSaveFailure,
} from './task-line-item-limits'
import { FreeTextLineOptions } from './FreeTextLineOptions'
import { StagedLaborHint } from './StagedLaborHint'
import { useStagedLabor } from './useStagedLaborResolution'
import { useCatalogSearch } from '@/api/workshop'
import type {
  CatalogPartSearchItem,
  LaborOperationSearchItem,
  WorkshopLineItemType,
} from '@/api/types'
import { formatNumber } from '@/lib/format'
import { formatCurrency } from '@/lib/utils'
import { PartBlockerList } from '@/features/workshop/components/PartBlockerList'
import { Badge } from '@/components/ui/badge'
import {
  Command,
  CommandGroup,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { Button } from '@/components/ui/button'
import { RequestedTextNote } from '@/components/workshop/RequestedTextNote'
import { Input } from '@/components/ui/input'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'

export interface TaskLineItem {
  id: string
  type: WorkshopLineItemType
  itemNo: string
  description: string
  /** The mechanic's own request text (AUT-2309). */
  requestedText?: string | null
  qty: number
  unitPrice: number
  laborOperationId?: string | null
  standardAw?: number | null
  actualHours?: number | null
  internalCostRate?: number | null
  /** Stock item of a part; a part without it is free text. */
  catalogItemId?: string | null
  /** Part state of the server; with `blocksCompletion` the row offers the next step (issue, cancel, pick). */
  partExecutionStatus?: string | null
  blocksCompletion?: boolean
}

export interface TaskLineItemEditorProps {
  workshopOrderId: string
  /** With a vehicle and customer, labor time and rate follow the fitment and price group. */
  laborContext?: LaborResolveContext
  taskId: string
  lineItems: TaskLineItem[]
  readOnly: boolean
  onLineItemsChange: (items: TaskLineItem[]) => void | Promise<LineItemSaveFailure | undefined>
}

interface StagedLineItemDraft {
  type: WorkshopLineItemType
  itemNo: string
  description: string
  unitPrice: number
  label: string
  catalogItemId?: string
  laborOperationId?: string
  standardAw?: number | null
  hint?: LaborResolvedHint | null
  isResolving?: boolean
}

const STABLE_EMPTY_LABOR: LaborOperationSearchItem[] = []
const STABLE_EMPTY_PARTS: CatalogPartSearchItem[] = []
const SEARCH_DEBOUNCE_MS = 300
const MERGE_FLASH_DURATION_MS = 500
const QUANTITY_POP_DURATION_MS = 240

function lineTypeBadgeLabel(type: WorkshopLineItemType, t: TFunction<'workshop'>): string {
  return t(`taskLineEditor.type.${type}`)
}

function formatHours(value: number | null | undefined) {
  if (value == null) return '—'
  return formatNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function calculateEfficiencyRatio(
  standardAw: number | null | undefined,
  actualHours: number | null | undefined,
) {
  if (standardAw == null || actualHours == null || actualHours <= 0) return null
  return standardAw / actualHours
}

function getEfficiencyBadgeClass(ratio: number) {
  if (ratio >= 1) {
    return 'border-success/30 bg-success/15 text-success'
  }
  return 'border-warning/30 bg-warning/15 text-warning'
}

/** Next step of a part that blocks completing the task (issue, cancel the request, pick). */
function LinePartActions({ item, readOnly, orderId, taskId }: { item: TaskLineItem; readOnly: boolean; orderId: string; taskId: string }) {
  if (readOnly || item.type !== 'PART' || !item.blocksCompletion) return null
  return (
    <div className='text-xs'>
      <PartBlockerList orderId={orderId} taskId={taskId} lines={[item]} />
    </div>
  )
}

function FreeTextPartBadge({ item, label }: { item: TaskLineItem; label: string }) {
  const isFreeText =
    (item.type === 'PART' && !item.catalogItemId) ||
    (item.type === 'LABOR' && !item.laborOperationId)
  if (!isFreeText) return null
  return (
    <Badge variant='outline' className='text-xs'>
      {label}
    </Badge>
  )
}

export function TaskLineItemEditor({
  workshopOrderId,
  laborContext,
  taskId,
  lineItems,
  readOnly,
  onLineItemsChange,
}: TaskLineItemEditorProps) {
  const { t } = useTranslation('glossary')
  const { t: tw } = useTranslation('workshop')
  useEffect(() => {
    void ensureNamespaceLoaded('glossary')
    void ensureNamespaceLoaded('workshop')
  }, [])
  const [searchQuery, setSearchQuery] = useState('')
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('')
  const [newQty, setNewQty] = useState('1')
  const [stagedLineItem, setStagedLineItem] = useState<StagedLineItemDraft | null>(null)
  const [highlightedRowId, setHighlightedRowId] = useState<string | null>(null)
  const [poppedQtyRowId, setPoppedQtyRowId] = useState<string | null>(null)
  const [limitErrors, setLimitErrors] = useState<Record<string, true>>({})
  const [sumTooLarge, setSumTooLarge] = useState(false)
  const itemInputRef = useRef<HTMLInputElement | null>(null)
  const qtyInputRef = useRef<HTMLInputElement | null>(null)
  const rowFlashTimeoutRef = useRef<number | null>(null)
  const qtyPopTimeoutRef = useRef<number | null>(null)

  const queryForSearch = stagedLineItem ? '' : debouncedSearchQuery
  const { data: catalogSearch, isFetching: isSearchingCatalog } = useCatalogSearch(
    queryForSearch,
    workshopOrderId,
    true,
  )
  const {
    resolveStagedLabor,
    internalCostRate: stagedLaborInternalCostRate,
    isFetchingOperation: isFetchingStagedLaborOperation,
  } = useStagedLabor(laborContext, stagedLineItem, setStagedLineItem, setNewQty)
  const laborSuggestions = catalogSearch?.labor ?? STABLE_EMPTY_LABOR
  const partSuggestions = catalogSearch?.parts ?? STABLE_EMPTY_PARTS

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setDebouncedSearchQuery(searchQuery.trim())
    }, SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timeout)
  }, [searchQuery])

  useEffect(() => {
    return () => {
      if (rowFlashTimeoutRef.current) {
        window.clearTimeout(rowFlashTimeoutRef.current)
      }
      if (qtyPopTimeoutRef.current) {
        window.clearTimeout(qtyPopTimeoutRef.current)
      }
    }
  }, [])

  function clearQuickEntry() {
    setSearchQuery('')
    setDebouncedSearchQuery('')
    setStagedLineItem(null)
    requestAnimationFrame(() => itemInputRef.current?.focus())
  }

  function triggerMergeFeedback(lineItemId: string) {
    if (rowFlashTimeoutRef.current) {
      window.clearTimeout(rowFlashTimeoutRef.current)
    }
    if (qtyPopTimeoutRef.current) {
      window.clearTimeout(qtyPopTimeoutRef.current)
    }
    setHighlightedRowId(lineItemId)
    setPoppedQtyRowId(lineItemId)
    rowFlashTimeoutRef.current = window.setTimeout(() => {
      setHighlightedRowId(null)
    }, MERGE_FLASH_DURATION_MS)
    qtyPopTimeoutRef.current = window.setTimeout(() => {
      setPoppedQtyRowId(null)
    }, QUANTITY_POP_DURATION_MS)
  }

  function addOrMergeLineItem(next: TaskLineItem) {
    if (readOnly) return
    const { items, mergedId } = mergeLineItem(lineItems, next)
    void saveItems(items)
    if (mergedId) triggerMergeFeedback(mergedId)

    setNewQty('1')
    clearQuickEntry()
  }

  function stageLaborOperation(operation: LaborOperationSearchItem) {
    setStagedLineItem({
      type: 'LABOR',
      itemNo: operation.code,
      description: operation.description,
      unitPrice: operation.hourlyRate,
      label: `${operation.code} · ${operation.description}`,
      laborOperationId: operation.id,
      standardAw: operation.standardHours,
    })
    void resolveStagedLabor(operation)
    setSearchQuery(`${operation.code} · ${operation.description}`)
    setDebouncedSearchQuery('')
    setNewQty(String(operation.standardHours))
    requestAnimationFrame(() => {
      qtyInputRef.current?.focus()
      qtyInputRef.current?.select()
    })
  }

  function stagePart(part: CatalogPartSearchItem) {
    setStagedLineItem({
      type: 'PART',
      itemNo: part.supplierPartNumber,
      description: `${part.brand} · ${part.description}`,
      unitPrice: part.retailPrice ?? 0,
      label: `${part.supplierPartNumber} · ${part.brand} · ${part.description}`,
      catalogItemId: part.catalogItemId ?? undefined,
    })
    setSearchQuery(`${part.supplierPartNumber} · ${part.brand} · ${part.description}`)
    setDebouncedSearchQuery('')
    setNewQty('1')
    requestAnimationFrame(() => {
      qtyInputRef.current?.focus()
      qtyInputRef.current?.select()
    })
  }

  function stageFreeText(type: WorkshopLineItemType) {
    const text = searchQuery.trim()
    if (!text) return
    setStagedLineItem(buildFreeTextDraft(type, text, laborSuggestions[0]?.hourlyRate))
    setSearchQuery(text)
    setDebouncedSearchQuery('')
    setNewQty('1')
    requestAnimationFrame(() => {
      qtyInputRef.current?.focus()
      qtyInputRef.current?.select()
    })
  }

  function stageFromKeyboard() {
    const firstLabor = laborSuggestions[0]
    if (firstLabor) {
      stageLaborOperation(firstLabor)
      return
    }
    const firstPart = partSuggestions[0]
    if (firstPart) {
      stagePart(firstPart)
    }
  }

  function confirmStagedItem() {
    if (readOnly || !stagedLineItem || isStagedLaborMetadataLoading) return
    const safeQty = toSafeQuantity(newQty)

    addOrMergeLineItem({
      id: `li-${taskId}-${lineItems.length + 1}`,
      type: stagedLineItem.type,
      itemNo: stagedLineItem.itemNo,
      description: stagedLineItem.description,
      qty: safeQty,
      unitPrice: stagedLineItem.unitPrice,
      catalogItemId: stagedLineItem.catalogItemId ?? null,
      ...buildLaborMetadata(stagedLineItem, safeQty, stagedLaborInternalCostRate),
    })
  }

  function handleSearchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Enter') return
    event.preventDefault()
    if (stagedLineItem) {
      qtyInputRef.current?.focus()
      qtyInputRef.current?.select()
      return
    }
    if (!isSuggestionStateReady) return
    stageFromKeyboard()
  }

  function handleQtyKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Enter') return
    event.preventDefault()
    confirmStagedItem()
  }

  /** Saves the lines; a refused order total (422) is shown at the table and the typed values stay. */
  async function saveItems(items: TaskLineItem[]) {
    const failure = await onLineItemsChange(items)
    setSumTooLarge(failure === LINE_SUM_TOO_LARGE)
  }

  /** True (and marks the field) when the value is above the column cap; the field keeps what was typed. */
  function flagLimit(itemId: string, field: LineItemLimitField, value: number): boolean {
    const key = lineItemLimitErrorId(itemId, field)
    const exceeded = exceedsLineItemLimit(field, value)
    setLimitErrors((previous) => {
      if (exceeded === Boolean(previous[key])) return previous
      const next = { ...previous }
      if (exceeded) next[key] = true
      else delete next[key]
      return next
    })
    return exceeded
  }

  function limitError(itemId: string, field: LineItemLimitField) {
    return limitErrors[lineItemLimitErrorId(itemId, field)] ? (
      <LineItemLimitError itemId={itemId} field={field} />
    ) : null
  }

  function limitProps(itemId: string, field: LineItemLimitField) {
    const key = lineItemLimitErrorId(itemId, field)
    return limitErrors[key] ? { 'aria-invalid': true, 'aria-describedby': key } : {}
  }

  function updateLineItemQuantity(lineItemId: string, nextQty: number) {
    if (readOnly || !Number.isFinite(nextQty) || nextQty <= 0) return
    const target = lineItems.find((lineItem) => lineItem.id === lineItemId)
    if (!target || target.qty === nextQty) return

    void saveItems(patchLineItem(lineItems, lineItemId, { qty: nextQty }))
  }

  function updateLineItemUnitPrice(lineItemId: string, nextUnitPrice: number) {
    if (readOnly || !Number.isFinite(nextUnitPrice) || nextUnitPrice < 0) return
    const target = lineItems.find((lineItem) => lineItem.id === lineItemId)
    if (!target || target.unitPrice === nextUnitPrice) return

    void saveItems(patchLineItem(lineItems, lineItemId, { unitPrice: nextUnitPrice }))
  }

  function updateLaborActualHours(lineItemId: string, nextActualHours: number | null) {
    if (readOnly) return
    const target = lineItems.find((lineItem) => lineItem.id === lineItemId)
    if (!target || target.type !== 'LABOR') return
    if ((target.actualHours ?? null) === nextActualHours) return

    void saveItems(patchLineItem(lineItems, lineItemId, { actualHours: nextActualHours }))
  }

  function removeLineItem(lineItemId: string) {
    if (readOnly) return
    void saveItems(lineItems.filter((lineItem) => lineItem.id !== lineItemId))
  }

  const normalizedSearchQuery = searchQuery.trim()
  const showSuggestions = !stagedLineItem && normalizedSearchQuery.length >= 2
  const hasResults = laborSuggestions.length > 0 || partSuggestions.length > 0
  const isSuggestionStateReady =
    normalizedSearchQuery.length >= 2 &&
    debouncedSearchQuery === normalizedSearchQuery &&
    !isSearchingCatalog &&
    hasResults
  const isStagedLaborMetadataLoading = isStagedLaborLoading(
    stagedLineItem,
    isFetchingStagedLaborOperation,
  )
  const partsSubtotal = sumLineItems(lineItems, 'PART')
  const feesSubtotal = sumLineItems(lineItems, 'FEE')
  const laborSubtotal = sumLineItems(lineItems, 'LABOR')
  const taskTotal = partsSubtotal + feesSubtotal + laborSubtotal

  return (
    <div className='space-y-4' data-workshop-task-editor={taskId}>
      {!readOnly && (
        <div className='border rounded-xl bg-muted/40 px-3 py-2'>
          <div className='grid grid-cols-[1fr_70px_auto] gap-2'>
            <div className='relative'>
              <Input
                ref={itemInputRef}
                value={searchQuery}
                onChange={(event) => {
                  if (stagedLineItem) {
                    setStagedLineItem(null)
                  }
                  setSearchQuery(event.target.value)
                }}
                onKeyDown={handleSearchKeyDown}
                placeholder={tw('taskLineEditor.searchPlaceholder')}
                className='h-8 text-xs'
              />
              {showSuggestions && (
                <div className='absolute left-0 top-full z-20 mt-1 w-max min-w-64 max-w-[calc(100vw-3rem)] rounded-md sm:w-full sm:max-w-none border bg-popover shadow-md'>
                  <Command shouldFilter={false}>
                    <CommandList className='max-h-64' aria-label={tw('taskLineEditor.suggestionsAria')}>
                      {!isSearchingCatalog && !hasResults && (
                        <div className='px-2 py-3 text-center text-xs text-muted-foreground'>
                          {tw('taskLineEditor.noResults')}
                        </div>
                      )}
                      {!isSearchingCatalog && !hasResults && (
                        <FreeTextLineOptions text={normalizedSearchQuery} onSelect={stageFreeText} />
                      )}
                      {laborSuggestions.length > 0 && (
                        <CommandGroup heading={tw('taskLineEditor.laborGroup')}>
                          {laborSuggestions.map((operation) => (
                            <CommandItem
                              key={operation.id}
                              onSelect={() => stageLaborOperation(operation)}
                            >
                              <div className='flex w-full items-center justify-between gap-2'>
                                <div className='min-w-0'>
                                  <div className='text-xs font-medium'>{operation.code}</div>
                                  <div className='truncate text-xs text-muted-foreground'>
                                    {operation.description}
                                  </div>
                                </div>
                                <div className='shrink-0 text-xs text-muted-foreground'>
                                  {tw('taskLineEditor.laborHours', { hours: formatHours(operation.standardHours) })}
                                </div>
                              </div>
                            </CommandItem>
                          ))}
                        </CommandGroup>
                      )}
                      {partSuggestions.length > 0 && (
                        <CommandGroup heading={tw('taskLineEditor.partsGroup')}>
                          {partSuggestions.map((part) => (
                            <CommandItem
                              key={part.id}
                              onSelect={() => stagePart(part)}
                            >
                              <div className='flex w-full items-center justify-between gap-2'>
                                <div className='min-w-0'>
                                  <div className='text-xs font-medium'>
                                    {part.supplierPartNumber}
                                    {part.oemNumber ? ` · OEM ${part.oemNumber}` : ''}
                                  </div>
                                  <div className='truncate text-xs text-muted-foreground'>
                                    {part.brand} · {part.description}
                                  </div>
                                </div>
                                <div className='shrink-0 text-right text-xs text-muted-foreground'>
                                  <div>{formatCurrency(part.retailPrice ?? 0)}</div>
                                  <div>{tw('taskLineEditor.stock', { qty: part.quantityOnHand })}</div>
                                </div>
                              </div>
                            </CommandItem>
                          ))}
                        </CommandGroup>
                      )}
                      {!isSearchingCatalog && hasResults && (
                        <FreeTextLineOptions text={normalizedSearchQuery} onSelect={stageFreeText} />
                      )}
                      {isSearchingCatalog && (
                        <div className='px-2 py-2 text-xs text-muted-foreground'>{tw('taskLineEditor.searching')}</div>
                      )}
                    </CommandList>
                  </Command>
                </div>
              )}
            </div>
            <Input
              ref={qtyInputRef}
              value={newQty}
              onChange={(event) => setNewQty(event.target.value)}
              onKeyDown={handleQtyKeyDown}
              placeholder={tw('taskLineEditor.qtyPlaceholder')}
              className='h-8 text-xs text-right'
              disabled={!stagedLineItem}
            />
            <Button
              type='button'
              size='sm'
              className='h-8 px-3 text-xs'
              onClick={confirmStagedItem}
              disabled={!stagedLineItem || isStagedLaborMetadataLoading}
            >
              {tw('taskLineEditor.add')}
            </Button>
          </div>
          {isStagedLaborMetadataLoading && (
            <p className='mt-1 text-xs text-muted-foreground'>{tw('taskLineEditor.loadingLaborMeta')}</p>
          )}
          {stagedLineItem && (
            <p className='mt-1 truncate text-xs text-muted-foreground'>
              {stagedLineItem.label}
            </p>
          )}
          <StagedLaborHint draft={stagedLineItem} />
        </div>
      )}

      <div className='border rounded-xl overflow-hidden'>
        <div className='max-h-[420px] overflow-auto'>
          <Table>
            <TableHeader className='sticky top-0 bg-background z-10'>
              <TableRow className='hover:bg-transparent'>
                <TableHead className='w-[84px] text-xs'>{tw('taskLineEditor.colType')}</TableHead>
                <TableHead className='text-xs'>{tw('taskLineEditor.colItemNo')}</TableHead>
                <TableHead className='text-xs'>{tw('taskLineEditor.colDescription')}</TableHead>
                <TableHead className='w-[80px] text-xs'>{tw('taskLineEditor.colQty')}</TableHead>
                <TableHead className='w-[112px] text-xs'>{tw('taskLineEditor.colUnitPrice')}</TableHead>
                {!readOnly && <TableHead className='w-[48px] text-xs' />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {lineItems.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={readOnly ? 5 : 6}
                    className='py-6 text-center text-sm text-muted-foreground'
                  >
                    {tw('taskLineEditor.empty')}
                  </TableCell>
                </TableRow>
              )}
              {lineItems.map((item) => {
                const standardHours = laborStandardHours(item)
                const efficiencyRatio = calculateEfficiencyRatio(
                  standardHours,
                  item.actualHours,
                )

                return (
                  <TableRow
                    key={item.id}
                    className={`transition-colors duration-500 ${
                      highlightedRowId === item.id
                        ? 'bg-info/10'
                        : ''
                    }`}
                  >
                    <TableCell>
                      <Badge
                        variant={item.type === 'LABOR' ? 'secondary' : 'outline'}
                      >
                        {lineTypeBadgeLabel(item.type, tw)}
                      </Badge>
                    </TableCell>
                    <TableCell className='font-medium'>{item.itemNo}</TableCell>
                    <TableCell>
                      <div className='space-y-1'>
                        <div className='text-muted-foreground'>{item.description}</div>
                        <RequestedTextNote requestedText={item.requestedText} description={item.description} />
                        <FreeTextPartBadge item={item} label={tw('taskLineEditor.freeText')} />
                        <LinePartActions item={item} readOnly={readOnly} orderId={workshopOrderId} taskId={taskId} />
                        {item.type === 'LABOR' && (
                          <div className='flex flex-wrap items-center gap-2'>
                            <Badge variant='outline' className='text-xs'>
                              {tw('taskLineEditor.standardAw', { hours: formatHours(standardHours) })}
                            </Badge>
                            {readOnly ? (
                              <Badge variant='outline' className='text-xs'>
                                {tw('taskLineEditor.actualHours')} {formatHours(item.actualHours)}
                              </Badge>
                            ) : (
                              <div className='flex items-center gap-1'>
                                <span className='text-xs text-muted-foreground'>
                                  {tw('taskLineEditor.actualHours')}
                                </span>
                                <Input
                                  key={`${item.id}-${item.actualHours ?? 'none'}`}
                                  aria-label={tw('taskLineEditor.actualHoursAria')}
                                  defaultValue={
                                    item.actualHours != null ? String(item.actualHours) : ''
                                  }
                                  inputMode='decimal'
                                  enterKeyHint='done'
                                  className='h-7 w-20 text-right text-xs'
                                  {...limitProps(item.id, 'hours')}
                                  onKeyDown={(event) => {
                                    if (event.key === 'Enter') {
                                      event.currentTarget.blur()
                                    }
                                  }}
                                  onBlur={(event) => {
                                    const rawValue = event.currentTarget.value.trim()
                                    if (rawValue === '') {
                                      flagLimit(item.id, 'hours', 0)
                                      updateLaborActualHours(item.id, null)
                                      return
                                    }

                                    const parsedHours = Number(rawValue)
                                    if (!Number.isFinite(parsedHours) || parsedHours < 0) {
                                      flagLimit(item.id, 'hours', 0)
                                      event.currentTarget.value =
                                        item.actualHours != null ? String(item.actualHours) : ''
                                      return
                                    }

                                    if (flagLimit(item.id, 'hours', parsedHours)) return
                                    event.currentTarget.value = String(parsedHours)
                                    updateLaborActualHours(item.id, parsedHours)
                                  }}
                                />
                                {limitError(item.id, 'hours')}
                              </div>
                            )}
                            {efficiencyRatio != null && (
                              <Badge
                                variant='outline'
                                className={`text-xs ${getEfficiencyBadgeClass(efficiencyRatio)}`}
                              >
                                {tw('taskLineEditor.efficiency', {
                                  ratio: formatNumber(efficiencyRatio, {
                                    minimumFractionDigits: 2,
                                    maximumFractionDigits: 2,
                                  }),
                                })}
                              </Badge>
                            )}
                          </div>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      {readOnly ? (
                        item.qty
                      ) : (
                        <motion.div
                          animate={
                            poppedQtyRowId === item.id
                              ? { scale: [1, 1.2, 1] }
                              : { scale: 1 }
                          }
                          transition={{ duration: 0.24, ease: 'easeOut' }}
                          className='origin-center'
                        >
                          <Input
                            key={`${item.id}-${item.qty}`}
                            aria-label={tw('taskLineEditor.quantityAria', { itemNo: item.itemNo })}
                            defaultValue={String(item.qty)}
                            inputMode='decimal'
                            className='h-7 w-16 text-right text-xs'
                            {...limitProps(item.id, 'qty')}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter') {
                                event.currentTarget.blur()
                              }
                            }}
                            onBlur={(event) => {
                              const parsedQty = Number(event.currentTarget.value)
                              if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
                                flagLimit(item.id, 'qty', 0)
                                event.currentTarget.value = String(item.qty)
                                return
                              }
                              if (flagLimit(item.id, 'qty', parsedQty)) return
                              event.currentTarget.value = String(parsedQty)
                              updateLineItemQuantity(item.id, parsedQty)
                            }}
                          />
                          {limitError(item.id, 'qty')}
                        </motion.div>
                      )}
                    </TableCell>
                    <TableCell>
                      {readOnly ? (
                        formatCurrency(item.unitPrice)
                      ) : (
                        <>
                        <Input
                          key={`${item.id}-${item.unitPrice}`}
                          aria-label={tw('taskLineEditor.unitPriceAria', { itemNo: item.itemNo })}
                          defaultValue={String(item.unitPrice)}
                          inputMode='decimal'
                          className='h-7 w-28 text-right text-xs'
                          {...limitProps(item.id, 'price')}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              event.currentTarget.blur()
                            }
                          }}
                          onBlur={(event) => {
                            const parsedPrice = Number(event.currentTarget.value)
                            if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
                              flagLimit(item.id, 'price', 0)
                              event.currentTarget.value = String(item.unitPrice)
                              return
                            }
                            if (flagLimit(item.id, 'price', parsedPrice)) return
                            event.currentTarget.value = String(parsedPrice)
                            updateLineItemUnitPrice(item.id, parsedPrice)
                          }}
                        />
                        {limitError(item.id, 'price')}
                        </>
                      )}
                    </TableCell>
                    {!readOnly && (
                      <TableCell>
                        <Button
                          type='button'
                          variant='ghost'
                          size='icon'
                          className='h-7 w-7 text-destructive hover:text-destructive'
                          aria-label={tw('taskLineEditor.deleteLineAria', { itemNo: item.itemNo })}
                          onClick={() => removeLineItem(item.id)}
                        >
                          <Trash2 className='h-3.5 w-3.5' />
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      </div>

      {sumTooLarge && (
        <p role='alert' className='text-xs text-destructive'>
          {tw('taskLineEditor.sumTooLarge')}
        </p>
      )}

      <div className='grid grid-cols-2 gap-2 md:grid-cols-4'>
        <div className='rounded-xl border bg-muted/40 px-3 py-2'>
          <div className='flex items-center gap-1.5 text-xs text-muted-foreground'>
            <Package className='h-3.5 w-3.5' />
            <span>{t('workshopTaskLine.partsSubtotal.short')}</span>
          </div>
          <div className='mt-1 text-sm font-medium'>{formatCurrency(partsSubtotal)}</div>
        </div>
        <div className='rounded-xl border bg-muted/40 px-3 py-2'>
          <div className='flex items-center gap-1.5 text-xs text-muted-foreground'>
            <Clock3 className='h-3.5 w-3.5' />
            <span>{t('workshopTaskLine.laborSubtotal.short')}</span>
          </div>
          <div className='mt-1 text-sm font-medium'>{formatCurrency(laborSubtotal)}</div>
        </div>
        <div className='rounded-xl border bg-muted/40 px-3 py-2'>
          <div className='flex items-center gap-1.5 text-xs text-muted-foreground'>
            <Receipt className='h-3.5 w-3.5' />
            <span>{t('workshopTaskLine.feesSubtotal.short')}</span>
          </div>
          <div className='mt-1 text-sm font-medium'>{formatCurrency(feesSubtotal)}</div>
        </div>
        <div className='rounded-xl border border-primary/20 bg-primary/10 px-3 py-2'>
          <div className='flex items-center gap-1.5 text-xs text-primary/80'>
            <CircleDollarSign className='h-3.5 w-3.5' />
            <span>{t('workshopTaskLine.taskTotal.short')}</span>
          </div>
          <div className='mt-1 text-sm font-semibold text-primary'>{formatCurrency(taskTotal)}</div>
        </div>
      </div>
    </div>
  )
}
