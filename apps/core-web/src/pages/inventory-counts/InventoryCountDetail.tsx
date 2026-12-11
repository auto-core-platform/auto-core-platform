import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import {
  useInventoryCount,
  useInventoryCountAction,
  useRequestInventoryRecount,
  useWriteInventoryCountEntry,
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
import { PAGE_HEADER_ROW } from '@/lib/page-header'
import { can } from '@/access/access'
import { canEnterCounts, defaultLineFilter, uncountedLineCount, type LineFilter } from './inventory-count-logic'
import { InventoryCountCompleteDialog } from './InventoryCountCompleteDialog'
import { InventoryCountHistory } from './InventoryCountHistory'
import { InventoryCountCancelDialog } from './InventoryCountCancelDialog'
import { InventoryCountLines } from './InventoryCountLines'
import { InventoryCountPostDialog } from './InventoryCountPostDialog'
import { InventoryCountPrintSheet } from './InventoryCountPrintSheet'
import { InventoryCountProgress } from './InventoryCountProgress'

function CountHeader({ count, context }: { count: InventoryCount; context: InventoryCountDetailContext }) {
  const { t } = useTranslation('inventory')
  const access = useAccess()
  const actions = useMemo(() => createInventoryCountDetailActions(t), [t])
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
          </div>
          <p className="text-sm text-muted-foreground">
            {t(`inventoryCounts.scope.${count.scope}`)} · {formatIsoDateOnly(count.effectiveDate)}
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
          {button(ENTITY_ACTION_IDS.inventoryCountComplete, 'default')}
          {button(ENTITY_ACTION_IDS.inventoryCountPost, 'default')}
          {button(ENTITY_ACTION_IDS.inventoryCountPrint)}
          {button(ENTITY_ACTION_IDS.inventoryCountCancel)}
          {button(ENTITY_ACTION_IDS.inventoryCountCancelCompleted)}
        </div>
      </div>
    </div>
  )
}

function LinesCard({ count, filter, onFilterChange }: { count: InventoryCount; filter: LineFilter; onFilterChange: (filter: LineFilter) => void }) {
  const { t } = useTranslation('inventory')
  const access = useAccess()
  const canEnter = canEnterCounts(count.status, access)
  const write = useWriteInventoryCountEntry(count.id)
  const recount = useRequestInventoryRecount(count.id)
  const { mutateAsync: requestRecount } = recount
  const onRequestRecount = useCallback((lineId: string) => requestRecount([lineId]), [requestRecount])
  const stableCount = useMemo(
    () => ({ id: count.id, status: count.status, countNumber: count.countNumber }),
    [count.id, count.status, count.countNumber],
  )
  return (
    <Card>
      <CardHeader className="flex-row items-center gap-2 space-y-0">
        <CardTitle className="text-base font-semibold">{t('inventoryCounts.detail.lines')}</CardTitle>
        <InfoHint label={t('inventoryCounts.detail.linesHintLabel')}>{t('inventoryCounts.detail.linesHint')}</InfoHint>
      </CardHeader>
      <CardContent>
        {count.lines.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {count.status === 'DRAFT' ? t('inventoryCounts.detail.emptyDraft') : t('inventoryCounts.detail.emptyLines')}
          </p>
        ) : (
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
              isWriting: write.isPending || recount.isPending,
              onEnter: (lineId, quantity) => write.mutateAsync({ lineId, quantity }),
            }}
          />
        )}
      </CardContent>
    </Card>
  )
}

export default function InventoryCountDetail() {
  const { t } = useTranslation('inventory')
  useEffect(() => {
    void ensureNamespaceLoaded('inventory')
  }, [])
  const { id = '' } = useParams<{ id: string }>()
  const { data: count, isLoading, error } = useInventoryCount(id)
  useDocumentTitle(count?.countNumber)
  const [postOpen, setPostOpen] = useState(false)
  const [completeOpen, setCompleteOpen] = useState(false)
  const [cancelOpen, setCancelOpen] = useState(false)
  const [chosenFilter, setLineFilter] = useState<LineFilter | null>(null)
  const actionMutation = useInventoryCountAction(id)

  const context: InventoryCountDetailContext = {
    run: (action) =>
      actionMutation.mutate(action, {
        onError: (error) => toast.error(getErrorMessage(error, t(`inventoryCounts.errors.${action}Failed`))),
      }),
    openComplete: () => setCompleteOpen(true),
    openPost: () => setPostOpen(true),
    openCancel: () => setCancelOpen(true),
    print: () => window.print(),
  }

  const lineFilter = chosenFilter ?? (count ? defaultLineFilter(count) : 'all')

  if (isLoading) return <DetailSkeleton label={t('inventoryCounts.detail.loading')} />
  if (error || !count) {
    return (
      <Empty>
        <EmptyDescription>{t('inventoryCounts.detail.notFound')}</EmptyDescription>
      </Empty>
    )
  }

  return (
    <div className="space-y-6">
      <CountHeader count={count} context={context} />
      <InventoryCountHistory count={count} />
      <InventoryCountProgress count={count} />
      <LinesCard count={count} filter={lineFilter} onFilterChange={setLineFilter} />
      <InventoryCountCompleteDialog
        uncounted={uncountedLineCount(count.lines)}
        open={completeOpen}
        onOpenChange={setCompleteOpen}
        onShowUncounted={() => setLineFilter('uncounted')}
        onCompleteAsZero={() => actionMutation.mutateAsync({ action: 'complete', uncountedAsZero: true })}
      />
      <InventoryCountCancelDialog open={cancelOpen} onOpenChange={setCancelOpen} onCancelCount={(reason) => actionMutation.mutateAsync({ action: 'cancel', reason })} />
      <InventoryCountPostDialog count={count} open={postOpen} onOpenChange={setPostOpen} onPost={() => actionMutation.mutateAsync('post')} />
      <InventoryCountPrintSheet count={count} />
    </div>
  )
}
