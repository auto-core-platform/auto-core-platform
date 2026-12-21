import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, ChevronDown, ChevronUp } from 'lucide-react'
import { toast } from 'sonner'
import {
  fenceResultToStatus,
  getSeenPriceOperationKeys,
  mapOperationDtoToStatus,
  markPriceOperationsSeen,
  useFenceInventoryPriceOperation,
  useInventoryPriceOperationsDiscovery,
  type GuardedPriceItemStatus,
  type InventoryPriceOperationDto,
} from '@/api/inventory-price-operations'
import type { InventoryItem } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { formatCurrency } from '@/lib/format'
import { GuardedPriceStateBadge } from './GuardedPriceStateBadge'
import { groupPriceOperations, type PriceOperationGroup } from './group-price-operations'

type OperationActionsProps = {
  operation: InventoryPriceOperationDto
  status: GuardedPriceItemStatus
  isFencing: boolean
  onFence: (op: InventoryPriceOperationDto) => void
  onMarkSeen: () => void
  onNewPreview?: (item: Pick<InventoryItem, 'id' | 'sku' | 'name'>) => void
}

function PriceOperationActions({
  operation,
  status,
  isFencing,
  onFence,
  onMarkSeen,
  onNewPreview,
}: OperationActionsProps) {
  const { t } = useTranslation('inventory')
  const isFinal = status !== 'PENDING' && status !== 'UNRESOLVED'
  const markSeenLabel = t('bulk.adjustPrice.discovery.markSeen')

  return (
    <div className="flex flex-wrap items-center gap-2">
      {status === 'UNRESOLVED' ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11 md:min-h-8"
          disabled={isFencing}
          onClick={() => onFence(operation)}
        >
          {isFencing ? t('bulk.adjustPrice.markingNotApplied') : t('bulk.adjustPrice.markNotApplied')}
        </Button>
      ) : null}
      {status === 'CONFLICT' && onNewPreview ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-11 md:min-h-8"
          onClick={() =>
            onNewPreview({
              id: operation.itemId,
              sku: operation.sku,
              name: operation.partName ?? t('bulk.adjustPrice.discovery.unknownPart'),
            })
          }
        >
          {t('bulk.adjustPrice.newPreview')}
        </Button>
      ) : null}
      {isFinal ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="min-h-11 min-w-11 md:min-h-8 md:min-w-8"
              aria-label={markSeenLabel}
              onClick={onMarkSeen}
            >
              <Check className="h-4 w-4" aria-hidden="true" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{markSeenLabel}</TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  )
}

type HistoryRowProps = {
  operation: InventoryPriceOperationDto
  statusOverride?: GuardedPriceItemStatus
  isFencing: boolean
  onFence: (op: InventoryPriceOperationDto) => void
  onMarkSeenKeys: (keys: string[]) => void
  onNewPreview?: (item: Pick<InventoryItem, 'id' | 'sku' | 'name'>) => void
}

function PriceOperationHistoryRow({
  operation,
  statusOverride,
  isFencing,
  onFence,
  onMarkSeenKeys,
  onNewPreview,
}: HistoryRowProps) {
  const { t } = useTranslation('inventory')
  const status = statusOverride ?? mapOperationDtoToStatus(operation)
  const transition = t('bulk.adjustPrice.discovery.priceTransition', {
    basis: formatCurrency(Number(operation.basis_retail_price)),
    target: formatCurrency(Number(operation.retail_price)),
  })

  return (
    <li className="flex flex-col gap-2 rounded-md border border-border bg-muted/40 px-2.5 py-2 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <GuardedPriceStateBadge status={status} />
        <span className="text-xs text-muted-foreground tabular-nums">{transition}</span>
      </div>
      <PriceOperationActions
        operation={operation}
        status={status}
        isFencing={isFencing}
        onFence={onFence}
        onMarkSeen={() => onMarkSeenKeys([operation.key])}
        onNewPreview={onNewPreview}
      />
    </li>
  )
}

type OperationGroupRowProps = {
  group: PriceOperationGroup
  statusOverrides: Record<string, GuardedPriceItemStatus>
  fencingKey: string | null
  historyExpanded: boolean
  onToggleHistory: () => void
  onFence: (op: InventoryPriceOperationDto) => void
  onMarkSeenKeys: (keys: string[]) => void
  onNewPreview?: (item: Pick<InventoryItem, 'id' | 'sku' | 'name'>) => void
}

function PriceOperationGroupRow({
  group,
  statusOverrides,
  fencingKey,
  historyExpanded,
  onToggleHistory,
  onFence,
  onMarkSeenKeys,
  onNewPreview,
}: OperationGroupRowProps) {
  const { t } = useTranslation('inventory')
  const { primary, history, finalKeys } = group
  const partName = primary.partName ?? t('bulk.adjustPrice.discovery.unknownPart')
  const partDetail = [primary.brand, primary.partNumber].filter(Boolean).join(' · ')
  const status = statusOverrides[primary.key] ?? mapOperationDtoToStatus(primary)
  const transition = t('bulk.adjustPrice.discovery.priceTransition', {
    basis: formatCurrency(Number(primary.basis_retail_price)),
    target: formatCurrency(Number(primary.retail_price)),
  })

  return (
    <li className="rounded-md border border-border bg-background p-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 max-w-[24ch] truncate font-medium text-foreground sm:max-w-[32ch]" title={partName}>
              {partName}
            </span>
            <GuardedPriceStateBadge status={status} />
            {history.length > 0 ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="min-h-11 px-2 text-xs text-muted-foreground md:min-h-7"
                aria-expanded={historyExpanded}
                onClick={onToggleHistory}
              >
                {historyExpanded ? <ChevronUp className="mr-1 h-3.5 w-3.5" aria-hidden="true" /> : <ChevronDown className="mr-1 h-3.5 w-3.5" aria-hidden="true" />}
                {t('bulk.adjustPrice.discovery.earlierOperations', { count: history.length })}
              </Button>
            ) : null}
          </div>
          {partDetail ? (
            <p className="truncate text-xs text-muted-foreground" title={partDetail}>
              {partDetail}
            </p>
          ) : null}
          <p className="text-xs text-muted-foreground tabular-nums">{transition}</p>
        </div>
        <PriceOperationActions
          operation={primary}
          status={status}
          isFencing={fencingKey === primary.key}
          onFence={onFence}
          onMarkSeen={() => onMarkSeenKeys(finalKeys)}
          onNewPreview={onNewPreview}
        />
      </div>
      {historyExpanded && history.length > 0 ? (
        <ul className="mt-2 space-y-1.5 border-t border-border pt-2">
          {history.map((op) => (
            <PriceOperationHistoryRow
              key={op.key}
              operation={op}
              statusOverride={statusOverrides[op.key]}
              isFencing={fencingKey === op.key}
              onFence={onFence}
              onMarkSeenKeys={onMarkSeenKeys}
              onNewPreview={onNewPreview}
            />
          ))}
        </ul>
      ) : null}
    </li>
  )
}

type BannerHeaderProps = {
  count: number
  hasFinal: boolean
  expanded: boolean
  onMarkAllSeen: () => void
  onToggleExpanded: () => void
}

function DiscoveryBannerHeader({ count, hasFinal, expanded, onMarkAllSeen, onToggleExpanded }: BannerHeaderProps) {
  const { t } = useTranslation('inventory')
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm font-medium text-foreground">
        {t('bulk.adjustPrice.discovery.bannerTitle', { count })}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {hasFinal ? (
          <Button type="button" variant="ghost" size="sm" className="min-h-11 md:min-h-8" onClick={onMarkAllSeen}>
            {t('bulk.adjustPrice.discovery.markAllSeen')}
          </Button>
        ) : null}
        <Button type="button" variant="outline" size="sm" className="min-h-11 md:min-h-8" aria-expanded={expanded} onClick={onToggleExpanded}>
          {expanded ? <ChevronUp className="mr-1 h-4 w-4" /> : <ChevronDown className="mr-1 h-4 w-4" />}
          {expanded ? t('bulk.adjustPrice.discovery.hideDetails') : t('bulk.adjustPrice.discovery.showDetails')}
        </Button>
      </div>
    </div>
  )
}

type PanelProps = {
  enabled: boolean
  onNewPreview?: (item: Pick<InventoryItem, 'id' | 'sku' | 'name'>) => void
}

/** Phone starts collapsed so the parts list stays on screen. An open list scrolls with the page. */
function pricePanelStartsExpanded(): boolean {
  const width = window.innerWidth
  if (!width) return true
  return width >= 768
}

export function InventoryPriceOperationsPanel({ enabled, onNewPreview }: PanelProps) {
  const { t } = useTranslation('inventory')
  const discovery = useInventoryPriceOperationsDiscovery(enabled)
  const fenceMutation = useFenceInventoryPriceOperation()
  const [seenKeys, setSeenKeys] = useState<Set<string>>(() => getSeenPriceOperationKeys())
  const [expanded, setExpanded] = useState(pricePanelStartsExpanded)
  const [expandedItems, setExpandedItems] = useState<Set<string>>(() => new Set())
  const [fencingKey, setFencingKey] = useState<string | null>(null)
  const [statusOverrides, setStatusOverrides] = useState<Record<string, GuardedPriceItemStatus>>({})

  const visibleOperations = useMemo(() => {
    const all = discovery.data?.pages.flatMap((page) => page.data) ?? []
    return all.filter((op) => op.state === 'ACCEPTED' || !seenKeys.has(op.key))
  }, [discovery.data, seenKeys])

  const groups = useMemo(
    () => groupPriceOperations(visibleOperations, statusOverrides),
    [visibleOperations, statusOverrides],
  )

  if (!enabled || groups.length === 0) return null

  const finalKeys = visibleOperations.filter((op) => op.state !== 'ACCEPTED').map((op) => op.key)

  const handleMarkSeenKeys = (keys: string[]) => {
    if (keys.length === 0) return
    markPriceOperationsSeen(keys)
    setSeenKeys((prev) => new Set([...prev, ...keys]))
  }

  const handleMarkAllSeen = () => {
    handleMarkSeenKeys(finalKeys)
  }

  const handleToggleItemHistory = (itemId: string) => {
    setExpandedItems((prev) => {
      const next = new Set(prev)
      if (next.has(itemId)) next.delete(itemId)
      else next.add(itemId)
      return next
    })
  }

  const handleFence = async (op: InventoryPriceOperationDto) => {
    setFencingKey(op.key)
    try {
      const result = await fenceMutation.mutateAsync({
        key: op.key,
        itemId: op.itemId,
        retail_price: Number(op.retail_price),
        expectedRevision: op.expectedRevision,
      })
      if (result.outcome !== 'OPERATION_UNRESOLVED') {
        setStatusOverrides((prev) => ({ ...prev, [op.key]: fenceResultToStatus(result) }))
      }
    } catch {
      toast.error(t('bulk.adjustPrice.states.outcomeUnavailable'))
    } finally {
      setFencingKey(null)
    }
  }

  return (
    <section aria-label={t('bulk.adjustPrice.discovery.panelHeading')} className="mb-4 rounded-md border border-border bg-card p-3">
      <DiscoveryBannerHeader
        count={groups.length}
        hasFinal={finalKeys.length > 0}
        expanded={expanded}
        onMarkAllSeen={handleMarkAllSeen}
        onToggleExpanded={() => setExpanded((prev) => !prev)}
      />
      {expanded ? (
        <div className="mt-3 space-y-2">
          <ul className="space-y-2">
            {groups.map((group) => (
              <PriceOperationGroupRow
                key={group.itemId}
                group={group}
                statusOverrides={statusOverrides}
                fencingKey={fencingKey}
                historyExpanded={expandedItems.has(group.itemId)}
                onToggleHistory={() => handleToggleItemHistory(group.itemId)}
                onFence={handleFence}
                onMarkSeenKeys={handleMarkSeenKeys}
                onNewPreview={onNewPreview}
              />
            ))}
          </ul>
          {discovery.hasNextPage ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-11 md:min-h-8"
              disabled={discovery.isFetchingNextPage}
              onClick={() => void discovery.fetchNextPage()}
            >
              {t('bulk.adjustPrice.discovery.loadMore')}
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}

