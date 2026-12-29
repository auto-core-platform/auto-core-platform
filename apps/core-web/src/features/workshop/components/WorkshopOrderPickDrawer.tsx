import { stripLeadingNoBrand } from '@/lib/part-line-text'
import { getErrorBody, getErrorCode, getErrorStatus } from '@/lib/error-utils'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import { Check, ChevronsUpDown, MapPin, Package, ScanLine } from 'lucide-react'
import { toast } from 'sonner'
import { formatToteLabel } from '@/features/workshop/tote-slip'
import { useToteSlipToast } from '@/features/workshop/use-tote-slip-toast'
import { useLocations } from '@/api/locations'
import { usePickWorkshopParts, useWorkshopOrder, useWorkshopPickAvailability } from '@/api/workshop'
import { stagingTotesKey, useWorkshopStagingTotes } from '@/api/workshop-staging-totes'
import { Link, useLocation } from 'react-router-dom'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import type { StorageLocation } from '@/api/locations'
import type { WorkshopPickAvailabilityLine } from '@/api/workshop'
import { PickLineStock, PickSortToggle, usePickLineOrder } from '@/features/workshop/components/PickLineStock'
import { PickLineBoxQuantity, PickLineBoxSummary } from '@/features/workshop/components/PickLineBoxQuantity'
import { PickDrawerOrderBadges, PickDrawerVehicleLine } from '@/features/workshop/components/PickDrawerOrderHeader'
import { usePickBinChoices } from '@/features/workshop/components/PickLineBins'
import { applyPickBins } from '@/features/workshop/pick-bins'
import { PickLineSuccessor } from '@/features/workshop/components/PickLineSuccessor'
import { PickDrawerFreeParts } from '@/features/workshop/components/PickDrawerFreeParts'
import { SuccessorPalette } from '@/features/workshop/SuccessorPalette'
import type { WorkshopOrder, WorkshopPickPartsPayload } from '@/api/types'
import { canManageWorkshopTasks } from '@/features/actions/action-role-predicates'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Separator } from '@/components/ui/separator'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { useStatusLabel } from '@/lib/i18n/enum-labels'
import { cn } from '@/lib/utils'
import { handlePickFailure } from '@/features/workshop/pick-failure'
import { usePickWaiting } from '@/features/workshop/use-pick-waiting'
import type { PickWaiting } from '@/features/workshop/use-pick-waiting'
import { PickDrawerActions } from '@/features/workshop/components/PickDrawerActions'
import { PickWaitingLeave } from '@/features/workshop/components/PickWaitingLeave'
import type { PickLineError } from '@/features/workshop/pick-failure'
import { getOrderedQuantity, getPickableQuantity } from '@/features/workshop/pick-availability'
import { usePickTakeFromStock } from '@/features/workshop/use-pick-take-from-stock'
import { usePickNotFound } from '@/features/workshop/use-pick-not-found'
import { PickNotFoundDialog } from '@/features/workshop/components/PickNotFoundDialog'
import { getPickDrawerLines, getPickRowDoneProps, isPickConfirmDisabled, getTotalOpenQuantity, normalizePickItems } from '@/features/workshop/pick-quantities'
import { isWorkshopOrderPickEligible } from '@/features/workshop/pick-utils'
import { getPickQuantityInputProps } from '@/features/workshop/pick-units'
import { PickQuantityReadback } from '@/features/workshop/components/PickQuantityReadback'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { useQuantityWithUnit } from '@/lib/inventory-unit'
import { parseGermanQuantity } from '@/lib/german-quantity'
import { formatQuantity, formatQuantityInput } from '@/lib/format/display'
import { ReplacedPartNote } from '@/components/ReplacedPartNote'
import { RequestedTextNote } from '@/components/workshop/RequestedTextNote'
import { usePickScanMode } from '@/features/workshop/pick-scan'
import type { PickScanFeedback } from '@/features/workshop/pick-scan'
import type { WorkshopPickDrawerLine } from '@/features/workshop/pick-quantities'
import { usePickScanKeys } from '@/features/workshop/pick-scan-keys'
import { usePickDraft, withScannedQuantities, withTypedQuantity } from '@/features/workshop/pick-draft'
import { PickCountMark, PickDraftNotice } from '@/features/workshop/components/PickDraftNotice'

interface WorkshopOrderPickDrawerProps {
  orderId: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Shown on the tote slip (the order detail has no mechanic name). */
  mechanicName?: string | null
  /** The page behind the drawer already offers "Durch Nachfolger ersetzen" in Cmd+K. */
  successorCommandsOnPage?: boolean
}

type WorkshopOrderPickDrawerBodyProps = WorkshopOrderPickDrawerProps & {
  areLocationsLoading: boolean
  isOrderLoading: boolean
  locations: StorageLocation[] | undefined
  order: WorkshopOrder | null | undefined
  waiting: PickWaiting
}

function PickDrawerLinesBadge({
  isOrderLoading,
  hasOrder,
  requiredLineCount,
}: {
  isOrderLoading: boolean
  hasOrder: boolean
  requiredLineCount: number
}) {
  const { t } = useTranslation('workshop')
  if (isOrderLoading) {
    return <Skeleton className='h-5 w-24 rounded-full' />
  }
  if (!hasOrder) {
    return null
  }
  return (
    <Badge variant='secondary'>
      {t('pick.drawer.linesBadge', { count: requiredLineCount })}
    </Badge>
  )
}

function PickDrawerTotalQtyBadge({
  isOrderLoading,
  totalOpenQuantity,
}: {
  isOrderLoading: boolean
  totalOpenQuantity: number
}) {
  const { t } = useTranslation('workshop')
  if (isOrderLoading) {
    return <Skeleton className='h-5 w-28 rounded-full' />
  }
  return (
    <Badge variant='outline'>
      {t('pick.drawer.totalQty', { qty: formatQuantity(totalOpenQuantity) })}
    </Badge>
  )
}

/** Stock facts (bin, reserved, available, Fehlmenge) per line id; `failed` when there are none to show. */
function usePickAvailability(orderId: string | null, open: boolean) {
  const { data, isError, refetch } = useWorkshopPickAvailability(orderId, open)
  const byLineId = useMemo(() => {
    const map = new Map<string, WorkshopPickAvailabilityLine>()
    for (const entry of data?.lines ?? []) map.set(entry.workshopTaskLineItemId, entry)
    return map
  }, [data])
  return { byLineId, failed: isError && !data, retry: () => void refetch() }
}

/** Without stock facts bin, availability and Fehlmenge are missing: say so instead of hiding them (AUT-4103). */
function PickStockError({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  const { t } = useTranslation(['workshop', 'common'])
  if (!failed) return null
  return (
    <div
      role='alert'
      className='flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive'
    >
      <span>{t('workshop:pick.drawer.stockUnavailable')}</span>
      <Button
        data-action-exempt='ui-state'
        type='button'
        variant='outline'
        size='sm'
        className='max-md:min-h-11'
        onClick={onRetry}
      >
        {t('common:dataTable.loading.retry')}
      </Button>
    </div>
  )
}

/** Occupying order number per tote id (other open orders only) and the free tote to preselect. */
function useToteOccupancy(orderId: string | null, open: boolean) {
  const { data } = useWorkshopStagingTotes(orderId, open)
  return useMemo(() => {
    const occupiedBy = new Map<string, string>()
    for (const tote of data?.totes ?? []) {
      if (tote.occupiedByOrderNumber) occupiedBy.set(tote.id, tote.occupiedByOrderNumber)
    }
    return { occupiedBy, suggestedId: data?.suggestedLocationId ?? null }
  }, [data])
}

function getOccupyingOrder(error: unknown): string {
  const orderNumber = getErrorBody(error)?.orderNumber
  return typeof orderNumber === 'string' ? orderNumber : ''
}

function PickDrawerApprovalNotice({ order }: { order: WorkshopOrderPickDrawerBodyProps['order'] }) {
  const { t } = useTranslation('workshop')
  const approval = order?.pick_approval
  if (!approval) return null
  return (
    <div
      role='status'
      data-testid='pick-approval-notice'
      className='rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-warning'
    >
      {t(approval === 'DECLINED' ? 'pick.drawer.declined' : 'pick.drawer.waitingApproval')}
    </div>
  )
}

function PickDrawerNotEligibleNotice({
  isOrderLoading,
  order,
  isPickEligible,
}: {
  isOrderLoading: boolean
  order: WorkshopOrderPickDrawerBodyProps['order']
  isPickEligible: boolean
}) {
  const { t } = useTranslation('workshop')
  // A declined KVA has its own notice (AUT-3875).
  if (isOrderLoading || !order || order.pick_approval === 'DECLINED' || isPickEligible) {
    return null
  }
  return (
    <div className='rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-warning flex items-start gap-2'>
      <MapPin className='h-4 w-4 mt-0.5 shrink-0' />
      {t('pick.drawer.notEligible')}
    </div>
  )
}

function PickLineErrorNotice({
  message,
  available,
  onUseAvailable,
}: {
  message: string
  available: number | null
  onUseAvailable: () => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <div role='alert' className='mt-1 flex flex-col items-end gap-1 text-right text-xs text-destructive'>
      <span>{message}</span>
      {available !== null ? (
        <button
          type='button'
          className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'min-h-11 sm:min-h-8')}
          onClick={onUseAvailable}
        >
          {t('pick.drawer.useAvailable', { available: formatQuantity(available) })}
        </button>
      ) : null}
    </div>
  )
}

function PickScanField({
  inputRef,
  feedback,
  isPickEligible,
  isPending,
  hasLines,
  onScan,
  onChoose,
}: {
  inputRef: React.RefObject<HTMLInputElement | null>
  feedback: PickScanFeedback
  isPickEligible: boolean
  isPending: boolean
  hasLines: boolean
  onScan: (code: string) => void
  onChoose: (line: WorkshopPickDrawerLine) => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <div className='space-y-2'>
      <div className='relative'>
        <ScanLine className='pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground' />
        <Input
          ref={inputRef}
          type='text'
          autoComplete='off'
          inputMode='none'
          className='h-11 pl-9 sm:h-9'
          placeholder={t('pick.drawer.scanPlaceholder')}
          aria-label={t('pick.drawer.scanLabel')}
          disabled={!isPickEligible || isPending || !hasLines}
          data-testid='pick-scan-input'
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return
            event.preventDefault()
            const input = event.currentTarget
            if (input.value.trim()) onScan(input.value)
            input.value = ''
          }}
        />
      </div>
      {feedback ? (
        <div
          role={feedback.ok ? 'status' : 'alert'}
          data-testid='pick-scan-feedback'
          className={cn(
            'rounded-md border px-3 py-2 text-sm',
            feedback.ok
              ? 'border-success/40 bg-success/10 text-success'
              : 'border-destructive/40 bg-destructive/10 text-destructive',
          )}
        >
          {feedback.text}
        </div>
      ) : null}
      {feedback?.choices ? (
        <div className='flex flex-wrap gap-2' data-testid='pick-scan-choices'>
          {feedback.choices.map((line) => (
            <Button
              data-action-exempt='ui-state'
              key={line.workshopTaskLineItemId}
              type='button'
              variant='outline'
              className='h-auto min-h-11 max-w-full whitespace-normal text-left'
              disabled={!isPickEligible || isPending}
              onClick={() => {
                onChoose(line)
                inputRef.current?.focus()
              }}
            >
              {line.itemNo} · {stripLeadingNoBrand(line.description)}
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function ToteEmptyState() {
  const { t } = useTranslation('workshop')
  const canCreateTote = can(useAccess(), 'stock.location.manage')
  const here = useLocation()
  const returnTo = encodeURIComponent(`${here.pathname}${here.search}`)
  return (
    <div className='space-y-1 px-3 py-2 text-left text-sm'>
      <p>{t('pick.drawer.noTote')}</p>
      {canCreateTote ? (
        <>
          <p className='text-muted-foreground'>{t('pick.drawer.noToteHint')}</p>
          <Link
            to={`/settings/locations?type=staging_tote&returnTo=${returnTo}`}
            className='inline-flex min-h-11 items-center font-medium underline underline-offset-4'
          >
            {t('pick.drawer.createTote')}
          </Link>
        </>
      ) : (
        <p className='text-muted-foreground'>{t('pick.drawer.noToteNoAccess')}</p>
      )}
    </div>
  )
}

type PickTote = { id: string; code: string; name: string }

interface PickToteFieldProps {
  assignedId: string | null
  selectedId: string | null
  stagingTotes: PickTote[]
  occupiedByTote: Map<string, string>
  isLoading: boolean
  isPending: boolean
  isOpen: boolean
  onOpenChange: (open: boolean) => void
  triggerRef: React.Ref<HTMLButtonElement>
  onSelect: (id: string) => void
}

function getAssignedToteId(order: WorkshopOrderPickDrawerBodyProps['order']): string | null {
  return order?.stagingLocationId ?? order?.staging_location_id ?? null
}

function pickToteId(assigned: string | null, chosen: string | null): string | null {
  return assigned ?? chosen
}

function toteLabel(tote: PickTote | undefined): string {
  return tote ? formatToteLabel(tote.code, tote.name) : ''
}

function AssignedToteBox({ tote }: { tote: PickTote | undefined }) {
  const { t } = useTranslation('workshop')
  return (
    <div
      className='flex min-h-11 items-center rounded-md border bg-muted/40 px-3 text-sm'
      data-testid='pick-tote-assigned'
    >
      <span className='truncate'>{t('pick.drawer.assignedTote', { tote: toteLabel(tote) })}</span>
    </div>
  )
}

function ToteOption({
  tote,
  isSelected,
  occupiedBy,
  onSelect,
}: {
  tote: PickTote
  isSelected: boolean
  occupiedBy: string | undefined
  onSelect: () => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <CommandItem
      value={`${tote.code} ${tote.name}`}
      disabled={Boolean(occupiedBy)}
      className='max-md:min-h-11'
      onSelect={onSelect}
    >
      <Check className={cn('h-4 w-4', isSelected ? 'opacity-100' : 'opacity-0')} />
      <span className='truncate'>{toteLabel(tote)}</span>
      {occupiedBy ? (
        <Badge variant='outline' className='ml-auto shrink-0' data-testid='pick-tote-occupied'>
          {t('pick.drawer.toteOccupied', { order: occupiedBy })}
        </Badge>
      ) : null}
    </CommandItem>
  )
}

function PickTotePicker({
  selectedId,
  stagingTotes,
  occupiedByTote,
  isPending,
  isOpen,
  onOpenChange,
  triggerRef,
  onSelect,
}: Omit<PickToteFieldProps, 'assignedId' | 'isLoading'>) {
  const { t } = useTranslation('workshop')
  const selectedTote = stagingTotes.find((tote) => tote.id === selectedId)
  return (
    <Popover open={isOpen} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button
          ref={triggerRef}
          type='button'
          variant='outline'
          role='combobox'
          aria-expanded={isOpen}
          className='w-full justify-between max-md:min-h-11'
          disabled={isPending}
        >
          <span className='truncate'>{toteLabel(selectedTote) || t('pick.drawer.selectTote')}</span>
          <ChevronsUpDown className='ml-2 h-4 w-4 shrink-0 opacity-50' />
        </Button>
      </PopoverTrigger>
      <PopoverContent className='w-[var(--radix-popover-trigger-width)] p-0' align='start'>
        <Command>
          <CommandInput
            placeholder={t('pick.drawer.searchTote')}
            aria-label={t('pick.drawer.searchToteAria')}
          />
          <CommandList>
            <CommandEmpty>
              <ToteEmptyState />
            </CommandEmpty>
            <CommandGroup>
              {stagingTotes.map((tote) => (
                <ToteOption
                  key={tote.id}
                  tote={tote}
                  isSelected={selectedId === tote.id}
                  occupiedBy={occupiedByTote.get(tote.id)}
                  onSelect={() => {
                    onSelect(tote.id)
                    onOpenChange(false)
                  }}
                />
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

/** Destination tote: fixed once the order is linked to one, otherwise a searchable picker. */
function PickToteField({ assignedId, isLoading, ...picker }: PickToteFieldProps) {
  const { t } = useTranslation('workshop')
  const { stagingTotes, selectedId } = picker
  const selectedTote = stagingTotes.find((tote) => tote.id === selectedId)
  const isInitialLoad = isLoading && stagingTotes.length === 0
  return (
    <div className='space-y-2'>
      <div className='text-sm font-medium text-foreground'>
        {t('pick.drawer.destinationTote')}
      </div>
      {isInitialLoad ? (
        <div className='space-y-2'>
          <Skeleton className='h-9 w-full rounded-md' />
          <Skeleton className='h-4 w-64 rounded' />
        </div>
      ) : null}
      {!isInitialLoad && assignedId ? <AssignedToteBox tote={selectedTote} /> : null}
      {!isInitialLoad && !assignedId ? <PickTotePicker {...picker} /> : null}
    </div>
  )
}

/** Delayed focus moves of the drawer: never out of a quantity field someone is already typing or scanning in. */
function focusUnlessEditing(target: HTMLElement | null) {
  const active = document.activeElement
  if (active instanceof HTMLInputElement && active.dataset.pickQuantity && active.form === target?.closest('form')) return
  target?.focus()
}

function WorkshopOrderPickDrawerBody({
  orderId,
  open,
  onOpenChange,
  areLocationsLoading,
  isOrderLoading,
  locations,
  order,
  mechanicName,
  waiting,
}: WorkshopOrderPickDrawerBodyProps) {
  const { t } = useTranslation('workshop')
  const slipToast = useToteSlipToast(orderId, mechanicName)
  const withUnit = useQuantityWithUnit()
  useEffect(() => {
    void ensureNamespaceLoaded('inventory')
  }, [])
  const statusLabel = useStatusLabel(order?.status ?? 'UNKNOWN')
  const queryClient = useQueryClient()
  const pickPartsMutation = usePickWorkshopParts()
  const availability = usePickAvailability(orderId, open)
  const availabilityByLineId = availability.byLineId
  const { occupiedBy: occupiedByTote, suggestedId: suggestedToteId } = useToteOccupancy(orderId, open)
  const isBusy = waiting.locks(pickPartsMutation.isPending)
  const toteTriggerRef = useRef<HTMLButtonElement | null>(null)
  const scanInputRef = useRef<HTMLInputElement | null>(null)

  const [isTotePopoverOpen, setIsTotePopoverOpen] = useState(false)
  const requiredPartLines = useMemo(() => getPickDrawerLines(order, availabilityByLineId), [order, availabilityByLineId])
  const { displayedLines, sortByLocation, toggleSort } = usePickLineOrder(requiredPartLines, availabilityByLineId)
  const binChoices = usePickBinChoices()
  const takeFromStock = usePickTakeFromStock(orderId, open, requiredPartLines, availabilityByLineId)
  const notFound = usePickNotFound(open, requiredPartLines, availabilityByLineId, binChoices.chosen)
  const requiredLineCount = requiredPartLines.length
  const totalOpenQuantity = getTotalOpenQuantity(requiredPartLines)
  const isPickEligible = isWorkshopOrderPickEligible(order)

  const defaultQuantitiesByLineId = useMemo(() => {
    const defaults: Record<string, string> = {}
    requiredPartLines.forEach((line) => {
      const pickable = getPickableQuantity(
        line.openQuantity,
        availabilityByLineId.get(line.workshopTaskLineItemId),
      )
      if (pickable > 0) {
        defaults[line.workshopTaskLineItemId] = formatQuantityInput(pickable)
      }
    })
    return defaults
  }, [requiredPartLines, availabilityByLineId])

  const assignedStagingLocationId = getAssignedToteId(order)
  const [chosenStagingLocationId, setSelectedStagingLocationId] = useState<string | null>(
    () => assignedStagingLocationId,
  )
  // An order already linked to a tote keeps it: the backend rejects any other one.
  const selectedStagingLocationId = pickToteId(assignedStagingLocationId, chosenStagingLocationId)
  // User edits only; untouched lines follow the defaults, which change once availability loads.
  const pickDraft = usePickDraft(orderId, requiredPartLines, Boolean(order))
  const { edits: quantityEdits, counted, scanStarted } = pickDraft.draft
  const quantitiesByLineId = useMemo(
    () => ({ ...defaultQuantitiesByLineId, ...quantityEdits }),
    [defaultQuantitiesByLineId, quantityEdits],
  )
  const isPrefilledQuantity = (lineId: string) =>
    quantityEdits[lineId] === undefined && Boolean(defaultQuantitiesByLineId[lineId])
  const [formError, setFormError] = useState<string | null>(null)
  const [lineError, setLineError] = useState<(PickLineError & { text: string }) | null>(null)

  useEffect(() => {
    if (suggestedToteId) {
      setSelectedStagingLocationId((current) => current ?? suggestedToteId)
    }
  }, [suggestedToteId])

  const stagingTotes = useMemo(
    () => (locations ?? []).filter((location) => location.type === 'staging_tote'),
    [locations],
  )
  const selectedTote = stagingTotes.find((tote) => tote.id === selectedStagingLocationId)

  const hasPositiveQuantity = useMemo(
    () =>
      requiredPartLines.some((line) => {
        if (line.openQuantity <= 0) return false
        return parseGermanQuantity(quantitiesByLineId[line.workshopTaskLineItemId] ?? '') > 0
      }),
    [requiredPartLines, quantitiesByLineId],
  )

  const selectTote = (id: string) => {
    setSelectedStagingLocationId(id)
    setFormError(null)
  }
  const { scan: handleScan, choose: chooseScanned, feedback: scanFeedback, reset: resetScan } = usePickScanMode(requiredPartLines, defaultQuantitiesByLineId, quantityEdits, scanStarted, (quantities, lineId) => {
    pickDraft.update((current) => withScannedQuantities(current, quantities, lineId))
    setFormError(null)
    setLineError(null)
  }, orderId, { list: stagingTotes, occupiedBy: occupiedByTote, assignedId: assignedStagingLocationId, select: selectTote })

  useEffect(() => {
    if (!open) return

    const focusTimer = window.setTimeout(() => {
      // Scanner ready right away when a tote is already set; otherwise start at the tote picker.
      focusUnlessEditing(selectedStagingLocationId ? scanInputRef.current : toteTriggerRef.current)
    }, 20)

    return () => window.clearTimeout(focusTimer)
  }, [open, selectedStagingLocationId])

  const setTypedQuantity = (lineId: string, quantity: number) => {
    setLineError(null)
    setFormError(null)
    pickDraft.update((current) => withTypedQuantity(current, lineId, formatQuantityInput(quantity)))
  }

  const handlePickAll = () => {
    pickDraft.update((current) => ({ ...current, edits: {}, counted: [] }))
    setFormError(null)
    setLineError(null)
  }

  const handleUseAvailable = () => {
    if (!lineError || lineError.available === null) return
    const { lineId, available } = lineError
    pickDraft.update((current) => ({ ...current, edits: { ...current.edits, [lineId]: String(available) } }))
    setLineError(null)
  }

  const normalizeItems = () => normalizePickItems(requiredPartLines, quantitiesByLineId, {
      invalid: (itemNo) => t('pick.drawer.qtyInvalid', { itemNo }),
      invalidDecimal: (itemNo) => t('pick.drawer.qtyInvalidDecimal', { itemNo }),
      exceedsOpen: (values) => t('pick.drawer.qtyExceedsOpen', values),
    })

  const handleConfirmPick = async () => {
    if (!orderId || !order || isBusy) {
      return
    }

    setFormError(null)
    setLineError(null)

    if (!isPickEligible) {
      const message = t('pick.drawer.notEligibleAnymore')
      setFormError(message)
      toast.error(message)
      return
    }

    if (!selectedStagingLocationId) {
      const message = t('pick.drawer.selectToteFirst')
      setFormError(message)
      return
    }

    const { items, error, overLine } = normalizeItems()
    if (overLine) {
      setLineError(overLine)
      return
    }
    if (error) {
      setFormError(error)
      return
    }

    if (items.length === 0) {
      const message = t('pick.drawer.qtyRequired')
      setFormError(message)
      return
    }

    // Bins are fixed at confirm time, so a pick that waits for the network books what was on screen.
    const payload = {
      destinationLocationId: selectedStagingLocationId,
      items: applyPickBins(items, availabilityByLineId, binChoices.chosen),
    }
    await waiting.book((wasHeld) => sendPick(orderId, payload, wasHeld ? order.order_number : null))
  }

  /** `bookedLaterFor`: order number of a pick that waited for the network; its message names order and tote. */
  const sendPick = async (id: string, payload: WorkshopPickPartsPayload, bookedLaterFor: string | null) => {
    try {
      await pickPartsMutation.mutateAsync({ orderId: id, payload })
      pickDraft.discard()
      queryClient.invalidateQueries({ queryKey: stagingTotesKey() })
      toast.success(
        bookedLaterFor
          ? t('pick.drawer.bookedLater', { order: bookedLaterFor, tote: selectedTote?.code ?? '' })
          : t('pick.drawer.success'),
        slipToast(t('pick.drawer.printSlip'), toteLabel(selectedTote)),
      )
      onOpenChange(false)
    } catch (error) {
      if (getErrorStatus(error) === 409 && getErrorCode(error) === 'STAGING_TOTE_OCCUPIED') {
        setFormError(t('pick.drawer.toteOccupiedError', { order: getOccupyingOrder(error) }))
        queryClient.invalidateQueries({ queryKey: stagingTotesKey() })
        return
      }
      handlePickFailure({
        error,
        orderId: id,
        lines: requiredPartLines,
        texts: {
          conflict: t('pick.drawer.conflict'),
          notFound: t('pick.drawer.notFound'),
          failed: t('pick.drawer.failed'),
          noAnswer: t('pick.drawer.noAnswer'),
        },
        queryClient,
        onClose: () => onOpenChange(false),
        onLineError: setLineError,
      })
    }
  }

  const isConfirmDisabled = isPickConfirmDisabled({
    isPickEligible,
    hasTote: Boolean(selectedStagingLocationId),
    hasPositiveQuantity,
    isPending: isBusy,
    isOrderLoading,
  })

  const handleKeyDown = usePickScanKeys({
    scanInputRef,
    isPickEligible,
    isPending: isBusy,
    lineCount: requiredLineCount,
    canConfirm: !isConfirmDisabled,
    snapshot: pickDraft.draft,
    restore: (draft) => pickDraft.update(() => draft),
    onScan: (code, draft) => handleScan(code, draft.edits),
    onConfirm: () => void handleConfirmPick(),
  })

  return (
    <form
      noValidate
      onKeyDownCapture={handleKeyDown}
      className='flex h-full flex-col'
      onSubmit={(event) => {
        event.preventDefault()
        void handleConfirmPick()
      }}
    >
      <SheetHeader className='px-4 py-4 border-b pr-14 text-left sm:px-6 sm:pr-16' data-pick-drawer-header='true'>
        <div className='flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between'>
          <div className='min-w-0'>
            <SheetTitle className='text-lg font-semibold flex items-center gap-2'>
              <Package className='h-4 w-4' />
              {t('pick.drawer.title')}
            </SheetTitle>
            <div className='mt-2 flex flex-wrap items-center gap-2'>
              <PickDrawerOrderBadges order={order} statusLabel={statusLabel} onClose={() => waiting.onOpenChange(false)} />
              <PickDrawerLinesBadge
                isOrderLoading={isOrderLoading}
                hasOrder={Boolean(order)}
                requiredLineCount={requiredLineCount}
              />
            </div>
            <PickDrawerVehicleLine order={order} mechanicName={mechanicName} />
          </div>

          <PickDrawerActions
            waiting={waiting}
            isSending={pickPartsMutation.isPending}
            isConfirmDisabled={isConfirmDisabled}
            onClose={() => onOpenChange(false)}
          />
        </div>
      </SheetHeader>

      <div className='px-4 sm:px-6 py-4 flex-1 min-h-0 flex flex-col gap-4'>
        <PickDrawerApprovalNotice order={order} />
        <PickDrawerFreeParts order={order} />

        <PickToteField
          assignedId={assignedStagingLocationId}
          selectedId={selectedStagingLocationId}
          stagingTotes={stagingTotes}
          occupiedByTote={occupiedByTote}
          isLoading={areLocationsLoading}
          isPending={isBusy}
          isOpen={isTotePopoverOpen}
          onOpenChange={setIsTotePopoverOpen}
          triggerRef={toteTriggerRef}
          onSelect={(id) => {
            selectTote(id)
            window.setTimeout(() => focusUnlessEditing(scanInputRef.current), 50)
          }}
        />

        <PickScanField
          inputRef={scanInputRef}
          feedback={scanFeedback}
          isPickEligible={isPickEligible}
          isPending={isBusy}
          hasLines={requiredPartLines.length > 0}
          onScan={handleScan}
          onChoose={chooseScanned}
        />

        <PickDraftNotice
          isSaved={pickDraft.isSaved}
          hasOrderChanged={pickDraft.hasOrderChanged}
          isPending={isBusy}
          onDiscard={() => {
            pickDraft.discard()
            resetScan()
            setFormError(null)
            setLineError(null)
            // The button disappears with the draft; keep the focus where the next scan is counted.
            scanInputRef.current?.focus()
          }}
        />

        <Separator />

        <div className='flex flex-wrap items-center justify-between gap-2 sm:gap-3'>
          <div className='text-sm font-medium'>{t('pick.drawer.requiredParts')}</div>
          <div className='flex flex-wrap items-center gap-2'>
            <PickDrawerTotalQtyBadge
              isOrderLoading={isOrderLoading}
              totalOpenQuantity={totalOpenQuantity}
            />
            <PickSortToggle active={sortByLocation} onToggle={toggleSort} />
            <Button
              data-action-exempt="ui-state"
              type='button'
              variant='ghost'
              size='sm'
              className='max-md:min-h-11'
              onClick={handlePickAll}
              disabled={totalOpenQuantity <= 0 || isBusy}
            >
              {t('pick.drawer.pickAll')}
            </Button>
          </div>
        </div>

        <PickStockError failed={availability.failed} onRetry={availability.retry} />

        <ScrollArea className='flex-1 min-w-0 sm:pr-2'>
          {isOrderLoading ? (
            <div className='space-y-2'>
              {Array.from({ length: 5 }).map((_, index) => (
                <Skeleton key={index} className='h-11 rounded-md' />
              ))}
            </div>
          ) : requiredPartLines.length === 0 ? (
            <Empty className='border p-6 md:p-6'>
              <EmptyDescription>{t('pick.drawer.noParts')}</EmptyDescription>
            </Empty>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className='px-2 sm:px-3'>{t('pick.drawer.colPart')}</TableHead>
                  <TableHead className='hidden sm:table-cell'>{t('pick.drawer.colTask')}</TableHead>
                  <TableHead className='hidden sm:table-cell text-right'>{t('pick.drawer.colRequired')}</TableHead>
                  <TableHead className='hidden sm:table-cell text-right'>{t('pick.drawer.colPicked')}</TableHead>
                  <TableHead className='hidden sm:table-cell text-right'>{t('pick.drawer.colOpen')}</TableHead>
                  <TableHead className='w-28 sm:w-[150px] px-2 sm:px-3 text-right'>{t('pick.drawer.colPickQty')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {displayedLines.map((line) => {
                  const fmt = (value: number) => withUnit(value, line.unit)
                  return (
                  <TableRow
                    key={line.workshopTaskLineItemId}
                    {...getPickRowDoneProps(line.openQuantity)}
                  >
                    <TableCell className='px-2 sm:px-3'>
                      <div className='font-medium break-words'>{line.itemNo}</div>
                      <div className='text-xs text-muted-foreground'>{stripLeadingNoBrand(line.description)}</div>
                      <RequestedTextNote requestedText={line.requestedText} description={line.description} />
                      <ReplacedPartNote replacesItemNo={line.replacesItemNo} />
                      <PickLineStock entry={availabilityByLineId.get(line.workshopTaskLineItemId)} lineId={line.workshopTaskLineItemId} takeFromStock={takeFromStock} onNotFound={isPickEligible ? notFound.reportFor(line.workshopTaskLineItemId) : undefined} binChoice={{
                        chosenId: binChoices.chosen[line.workshopTaskLineItemId],
                        rawQuantity: quantitiesByLineId[line.workshopTaskLineItemId] ?? '',
                        unit: line.unit,
                        disabled: !isPickEligible || isBusy,
                        onChoose: (binId) => {
                          binChoices.choose(line.workshopTaskLineItemId, binId)
                          setLineError(null)
                        },
                      }} />
                      <PickLineSuccessor order={order} lineId={line.workshopTaskLineItemId} ordered={getOrderedQuantity(availabilityByLineId.get(line.workshopTaskLineItemId))} />
                      <div className='text-xs text-muted-foreground sm:hidden'>
                        {line.taskTitle} · {t('pick.drawer.colRequired')}: {fmt(line.requiredQuantity)} · <PickLineBoxSummary line={line} format={fmt} /> · {t('pick.drawer.colOpen')}: {fmt(line.displayOpenQuantity)}
                      </div>
                    </TableCell>
                    <TableCell className='hidden sm:table-cell text-sm text-muted-foreground'>{line.taskTitle}</TableCell>
                    <TableCell className='hidden sm:table-cell text-right font-medium tabular-nums'>
                      {fmt(line.requiredQuantity)}
                    </TableCell>
                    <TableCell className='hidden sm:table-cell text-right tabular-nums'>
                      <PickLineBoxQuantity line={line} format={fmt} />
                    </TableCell>
                    <TableCell className='hidden sm:table-cell text-right font-medium tabular-nums'>
                      {fmt(line.displayOpenQuantity)}
                    </TableCell>
                    <TableCell className='px-2 sm:px-3'>
                      {line.openQuantity <= 0 ? (
                        <div className='flex h-11 items-center justify-end gap-1 text-sm sm:h-8'>
                          <Check
                            className='h-4 w-4 text-success'
                            role='img'
                            aria-label={t('pick.drawer.linePicked')}
                          />
                        </div>
                      ) : (
                      <>
                      <Input
                        {...getPickQuantityInputProps(line.unit)}
                        value={quantitiesByLineId[line.workshopTaskLineItemId] ?? ''}
                        aria-invalid={lineError?.lineId === line.workshopTaskLineItemId || undefined}
                        onChange={(event) => {
                          const value = event.target.value
                          setLineError(null)
                          pickDraft.update((current) => withTypedQuantity(current, line.workshopTaskLineItemId, value))
                          setFormError(null)
                        }}
                        className={cn('h-11 sm:h-8 text-right tabular-nums', isPrefilledQuantity(line.workshopTaskLineItemId) && 'border-dashed')}
                        aria-label={t('pick.drawer.qtyAria', {
                          description: line.description,
                          itemNo: line.itemNo,
                        })}
                        disabled={!isPickEligible || isBusy}
                      />
                      <PickQuantityReadback raw={quantitiesByLineId[line.workshopTaskLineItemId] ?? ''} unit={line.unit} />
                      <PickCountMark
                        isCounted={counted.includes(line.workshopTaskLineItemId)}
                        isPrefilled={isPrefilledQuantity(line.workshopTaskLineItemId)}
                      />
                      {lineError?.lineId === line.workshopTaskLineItemId ? (
                        <PickLineErrorNotice
                          message={lineError.text}
                          available={lineError.available}
                          onUseAvailable={handleUseAvailable}
                        />
                      ) : null}
                      </>
                      )}
                    </TableCell>
                  </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          )}
        </ScrollArea>

        <PickDrawerNotEligibleNotice
          isOrderLoading={isOrderLoading}
          order={order}
          isPickEligible={isPickEligible}
        />

        {notFound.target && orderId ? (
          <PickNotFoundDialog
            key={notFound.target.lineId}
            orderId={orderId}
            orderNumber={order?.order_number ?? ''}
            target={notFound.target}
            onClose={notFound.close}
            onReported={setTypedQuantity}
            onUseBin={(lineId, binId, quantity) => {
              binChoices.choose(lineId, binId)
              setTypedQuantity(lineId, quantity)
            }}
          />
        ) : null}

        {formError ? (
          <div className='rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive'>
            {formError}
          </div>
        ) : null}
      </div>
    </form>
  )
}

export function WorkshopOrderPickDrawer({
  orderId,
  open,
  onOpenChange,
  mechanicName,
  successorCommandsOnPage = false,
}: WorkshopOrderPickDrawerProps) {
  const { data: order, isLoading: isOrderLoading } = useWorkshopOrder(orderId ?? '')
  const { data: locations, isLoading: areLocationsLoading } = useLocations({ enabled: open })
  const access = useAccess()
  const waiting = usePickWaiting(onOpenChange)
  const drawerStateKey = open
    ? `${orderId ?? 'no-order'}:${order?.id ?? 'loading'}`
    : `closed:${orderId ?? 'no-order'}`

  if (!canManageWorkshopTasks(access)) return null

  return (
    <Sheet open={open} onOpenChange={waiting.onOpenChange}>
      <SuccessorPalette order={order} enabled={open && !successorCommandsOnPage} paletteKey='successor-pick' />
      <SheetContent side='right' aria-describedby={undefined} className='w-full sm:max-w-3xl p-0 flex h-full flex-col'>
        <WorkshopOrderPickDrawerBody
          key={drawerStateKey}
          orderId={orderId}
          open={open}
          onOpenChange={onOpenChange}
          order={order}
          mechanicName={mechanicName}
          locations={locations}
          isOrderLoading={isOrderLoading}
          areLocationsLoading={areLocationsLoading}
          waiting={waiting}
        />
      </SheetContent>
      <PickWaitingLeave waiting={waiting} />
    </Sheet>
  )
}
