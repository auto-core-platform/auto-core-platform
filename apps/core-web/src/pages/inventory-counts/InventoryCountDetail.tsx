import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import {
  useInventoryCount,
  useInventoryCountAction,
  useIsCountLineImplausible,
  useReadInventoryCountStatus,
  useRequestInventoryRecount,
  type InventoryCount,
} from '@/api/inventory-counts'
import { StatusBadge } from '@/components/status/StatusBadge'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { createInventoryCountDetailActions, type InventoryCountDetailContext } from '@/features/actions/inventory-count-actions'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { InfoHint } from '@/components/ui/info-hint'
import { DetailSkeleton } from '@/components/ui/skeleton-presets'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { getErrorMessage } from '@/lib/error-utils'
import { formatIsoDateOnly } from '@/lib/format'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { PAGE_HEADER_ROW } from '@/lib/page-header'
import { can } from '@/access/access'
import { canEnterCounts, defaultLineFilter, emptyLinesKey, itemListItemsWithoutLines, uncountedLineCount, uncountedStagedLines, unfinishedCounters, type LineFilter } from './inventory-count-logic'
import { useInventoryCountProtocol } from './use-inventory-count-protocol'
import { InventoryCountProtocolSheet } from './InventoryCountProtocolSheet'
import { InventoryCountAddLineButton, InventoryCountAddLineProvider, InventoryCountItemsWithoutStock } from './InventoryCountAddLineControl'
import { InventoryCountCompleteDialog } from './InventoryCountCompleteDialog'
import { InventoryCountFinish } from './InventoryCountFinish'
import { InventoryCountEntryQueueNotice } from './InventoryCountEntryQueueNotice'
import { useInventoryCountEntryQueue } from './use-inventory-count-entry-queue'
import { InventoryCountHistory } from './InventoryCountHistory'
import { InventoryCountCancelDialog } from './InventoryCountCancelDialog'
import { InventoryCountLines } from './InventoryCountLines'
import { InventoryCountPostDialog } from './InventoryCountPostDialog'
import { InventoryCountPrintSheet } from './InventoryCountPrintSheet'
import { InventoryCountProgress } from './InventoryCountProgress'

const PALETTE_ACTION_IDS: readonly string[] = [ENTITY_ACTION_IDS.inventoryCountExport, ENTITY_ACTION_IDS.inventoryCountProtocolPrint]

function CountHeader({ count, context, filter, onShowUncounted }: { count: InventoryCount; context: InventoryCountDetailContext; filter: LineFilter; onShowUncounted: () => void }) {
  const { t } = useTranslation('inventory')
  const access = useAccess()
  const actions = useMemo(() => createInventoryCountDetailActions(t), [t])
  const paletteActions = useMemo(() => actions.filter((candidate) => PALETTE_ACTION_IDS.includes(candidate.id)), [actions])
  usePublishCurrentRecordActions('inventory_count', count, paletteActions, context, access, count.countNumber)
  const button = (id: string, variant?: 'default' | 'outline') => {
    const action = actions.find((candidate) => candidate.id === id)
    return action ? (
      <RegistryActionButton action={action} record={count} runContext={context} access={access} variant={variant} showIcon={false} className="max-sm:min-h-11" />
    ) : null
  }
  return (
    <div className="space-y-2">
      <Link to="/inventory-counts" className="inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground hover:underline">
        <ArrowLeft className="size-4" aria-hidden />
        {t('inventoryCounts.detail.back')}
      </Link>
      <div className={PAGE_HEADER_ROW}>
        <div className="min-w-0 max-sm:w-full">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-semibold tracking-tight">{count.countNumber}</h1>
            <StatusBadge status={count.status} />
            {count.blindCount && can(access, 'stock.adjust') ? (
              <InfoHint label={t('inventoryCounts.detail.blindScopeHintLabel')} data-testid="inventory-count-blind-hint">
                {t('inventoryCounts.detail.blindScopeHint')}
              </InfoHint>
            ) : null}
          </div>
          {count.description ? (
            <p className="text-base font-medium" data-testid="inventory-count-description">
              {count.description}
            </p>
          ) : null}
          <p className="text-sm text-muted-foreground">
            {t(`inventoryCounts.scope.${count.scope}`)}
            {count.rootLocationCode ? ` ${count.rootLocationCode}` : ''} · {formatIsoDateOnly(count.effectiveDate)}
            {count.blindCount ? ` · ${t('inventoryCounts.detail.blind')}` : ''}
          </p>
          {count.status === 'CANCELLED' && count.cancelReason ? (
            <p className="text-sm" data-testid="inventory-count-cancel-reason">
              {t('inventoryCounts.detail.cancelReason')}: {count.cancelReason}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          {button(ENTITY_ACTION_IDS.inventoryCountOpen, 'default')}
          <InventoryCountFinish count={count} filter={filter} onShowUncounted={onShowUncounted} />
          {button(ENTITY_ACTION_IDS.inventoryCountComplete, 'default')}
          {button(ENTITY_ACTION_IDS.inventoryCountPost, 'default')}
          {button(ENTITY_ACTION_IDS.inventoryCountPrint)}
          {button(ENTITY_ACTION_IDS.inventoryCountExport)}
          {button(ENTITY_ACTION_IDS.inventoryCountProtocolPrint)}
          {button(ENTITY_ACTION_IDS.inventoryCountCancel)}
          {button(ENTITY_ACTION_IDS.inventoryCountCancelCompleted)}
        </div>
      </div>
    </div>
  )
}

/** Above the lines: the item-list items still needing a bin, or, with no lines at all, why the list is empty. */
function LinesNotice({ count, canEnter }: { count: InventoryCount; canEnter: boolean }) {
  const { t } = useTranslation('inventory')
  const withoutStock = canEnter ? itemListItemsWithoutLines(count) : []
  if (withoutStock.length > 0) return <InventoryCountItemsWithoutStock itemIds={withoutStock} />
  if (count.lines.length > 0) return null
  const key = emptyLinesKey(count.status, canEnter)
  if (key === 'draft') return null
  const text = key === 'open' ? t('inventoryCounts.detail.emptyOpen') : t('inventoryCounts.detail.emptyLines')
  return (
    <p className="text-sm text-muted-foreground" data-testid="inventory-count-empty">
      {text}
    </p>
  )
}

function LinesCard({ count, filter, onFilterChange }: { count: InventoryCount; filter: LineFilter; onFilterChange: (filter: LineFilter) => void }) {
  const { t } = useTranslation('inventory')
  const access = useAccess()
  const canEnter = canEnterCounts(count.status, access)
  const queue = useInventoryCountEntryQueue(count.id)
  const isImplausible = useIsCountLineImplausible(count.id)
  const recount = useRequestInventoryRecount(count.id)
  const { mutateAsync: requestRecount } = recount
  const onRequestRecount = useCallback((lineIds: string[]) => requestRecount(lineIds), [requestRecount])
  const stableCount = useMemo(
    () => ({ id: count.id, status: count.status, countNumber: count.countNumber, openedAt: count.openedAt }),
    [count.id, count.status, count.countNumber, count.openedAt],
  )
  return (
    <InventoryCountAddLineProvider count={count}>
    <Card>
      <CardHeader className="flex-row flex-wrap items-center gap-2 space-y-0">
        <CardTitle className="text-base font-semibold">{t('inventoryCounts.detail.lines')}</CardTitle>
        <InfoHint label={t('inventoryCounts.detail.linesHintLabel')}>{t('inventoryCounts.detail.linesHint')}</InfoHint>
        {canEnter ? (
          <div className="ml-auto max-sm:w-full">
            <InventoryCountAddLineButton count={count} />
          </div>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-3">
        <InventoryCountEntryQueueNotice countId={count.id} items={queue.items} offline={queue.offline} onDiscard={queue.discard} />
        <LinesNotice count={count} canEnter={canEnter} />
        {count.lines.length > 0 ? (
          <InventoryCountLines
            lines={count.lines}
            status={count.status}
            filter={filter}
            onFilterChange={onFilterChange}
            actions={{
              count: stableCount,
              canRequestRecount: count.status === 'COMPLETED' && can(access, 'stock.adjust'),
              onRequestRecount,
              canEnter,
              isWriting: recount.isPending,
              queued: queue.items,
              isImplausible,
              onEnter: (line, quantity, sessionCountedAt) =>
                queue.submit({ lineId: line.id, sku: line.sku, locationCode: line.locationCode, quantity, sessionCountedAt }),
            }}
          />
        ) : null}
      </CardContent>
    </Card>
    </InventoryCountAddLineProvider>
  )
}

function useDetailDialogs() {
  const [postOpen, setPostOpen] = useState(false)
  const [completeOpen, setCompleteOpen] = useState(false)
  const [cancelOpen, setCancelOpen] = useState(false)
  return { postOpen, setPostOpen, completeOpen, setCompleteOpen, cancelOpen, setCancelOpen }
}

type DialogSetters = ReturnType<typeof useDetailDialogs>

/** Page-level action context: status moves, dialogs, print and the protocol export. */
function useDetailContext(countId: string, runAction: ReturnType<typeof useInventoryCountAction>['mutate'], dialogs: DialogSetters) {
  const { t } = useTranslation('inventory')
  const { setPostOpen, setCompleteOpen, setCancelOpen } = dialogs
  const { sheet, printCountSheet, exportCsv, printProtocol } = useInventoryCountProtocol(countId)
  const context = useMemo<InventoryCountDetailContext>(
    () => ({
      run: (action) =>
        runAction(action, {
          onError: (error) => toast.error(getErrorMessage(error, t(`inventoryCounts.errors.${action}Failed`))),
        }),
      openComplete: () => setCompleteOpen(true),
      openPost: () => setPostOpen(true),
      openCancel: () => setCancelOpen(true),
      print: printCountSheet,
      exportProtocol: exportCsv,
      printProtocol,
    }),
    [runAction, t, setPostOpen, setCompleteOpen, setCancelOpen, printCountSheet, exportCsv, printProtocol],
  )
  return { context, protocolSheet: sheet }
}

/** The one sheet the print dialog gets: the protocol while it is being printed, else the count sheet. */
function PrintSheet({ count, protocol }: { count: InventoryCount; protocol: ReturnType<typeof useInventoryCountProtocol>['sheet'] }) {
  return protocol ? <InventoryCountProtocolSheet protocol={protocol} /> : <InventoryCountPrintSheet count={count} />
}

export default function InventoryCountDetail() {
  const { t } = useTranslation('inventory')
  useEffect(() => {
    void ensureNamespaceLoaded('inventory')
  }, [])
  const { id = '' } = useParams<{ id: string }>()
  const { data: count, isLoading } = useInventoryCount(id)
  const readStatus = useReadInventoryCountStatus(id)
  useDocumentTitle(count?.countNumber)
  const dialogs = useDetailDialogs()
  const [chosenFilter, setLineFilter] = useState<LineFilter | null>(null)
  const actionMutation = useInventoryCountAction(id)
  const recount = useRequestInventoryRecount(id)

  const { context, protocolSheet } = useDetailContext(id, actionMutation.mutate, dialogs)

  const lineFilter = chosenFilter ?? (count ? defaultLineFilter(count) : 'all')

  if (isLoading) return <DetailSkeleton label={t('inventoryCounts.detail.loading')} />
  // A failed refetch (Wi-Fi gap) keeps the cached count on screen, with its waiting quantities (AUT-3167).
  if (!count) {
    return (
      <Empty>
        <EmptyDescription>{t('inventoryCounts.detail.notFound')}</EmptyDescription>
      </Empty>
    )
  }

  return (
    <div className="space-y-6">
      <CountHeader count={count} context={context} filter={lineFilter} onShowUncounted={() => setLineFilter('uncounted')} />
      <InventoryCountHistory count={count} />
      <InventoryCountProgress count={count} />
      <LinesCard count={count} filter={lineFilter} onFilterChange={setLineFilter} />
      <InventoryCountCompleteDialog
        uncounted={uncountedLineCount(count.lines)}
        total={count.lines.length}
        skippedStaged={uncountedStagedLines(count.lines)}
        unfinished={unfinishedCounters(count).map((counter) => counter.name ?? t('inventoryCounts.detail.unknownCounter'))}
        open={dialogs.completeOpen}
        onOpenChange={dialogs.setCompleteOpen}
        onShowUncounted={() => setLineFilter('uncounted')}
        onCompleteAsZero={() => actionMutation.mutateAsync({ action: 'complete', uncountedAsZero: true })}
        onComplete={() => actionMutation.mutateAsync('complete')}
      />
      <InventoryCountCancelDialog open={dialogs.cancelOpen} onOpenChange={dialogs.setCancelOpen} countedLines={count.lines.length - uncountedLineCount(count.lines)} onCancelCount={(reason) => actionMutation.mutateAsync({ action: 'cancel', reason })} />
      <InventoryCountPostDialog count={count} open={dialogs.postOpen} onOpenChange={dialogs.setPostOpen} onPost={(recountLineIds) => actionMutation.mutateAsync({ action: 'post', recountLineIds })} onRefetchStatus={readStatus} onRequestRecount={recount.mutateAsync} />
      <PrintSheet count={count} protocol={protocolSheet} />
    </div>
  )
}
