import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { InfoHint } from '@/components/ui/info-hint'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createInventoryCountDiscardUnsavedAction, createInventoryCountDiscardUnsavedPaletteActions } from '@/features/actions/inventory-count-actions'
import { usePublishMountedRecordActions } from '@/features/actions/use-current-record-actions'
import { formatNumber } from '@/lib/format'
import type { QueuedCountEntry } from './inventory-count-entry-queue'

function EntryStatus({ entry }: { entry: QueuedCountEntry }) {
  const { t } = useTranslation('inventory')
  const values = { quantity: formatNumber(entry.quantity) }
  return entry.error ? (
    <span className="font-medium text-destructive">
      {t('inventoryCounts.queue.lineNotSaved', values)} · {entry.error}
    </span>
  ) : (
    <span className="font-medium text-warning">{t('inventoryCounts.queue.lineWaiting', values)}</span>
  )
}

/** On the line card: its quantities that the server does not have yet. */
export function QueuedLineMark({ lineId, queued }: { lineId: string; queued: readonly QueuedCountEntry[] }) {
  const entries = queued.filter((entry) => entry.lineId === lineId)
  return entries.map((entry) => (
    <p key={entry.id} className="text-sm" data-testid="inventory-count-queued-line">
      <EntryStatus entry={entry} />
    </p>
  ))
}

type NoticeProps = {
  countId: string
  items: readonly QueuedCountEntry[]
  offline: boolean
  onDiscard: (entryId: string) => void
}

function useDiscardActions({ countId, items, onDiscard }: Pick<NoticeProps, 'countId' | 'items' | 'onDiscard'>) {
  const { t } = useTranslation('inventory')
  const access = useAccess()
  const action = useMemo(() => createInventoryCountDiscardUnsavedAction(t), [t])
  const definitions = useMemo(() => createInventoryCountDiscardUnsavedPaletteActions(t, items.filter((entry) => entry.error)), [t, items])
  const records = useMemo(() => [{ id: countId }], [countId])
  const context = useMemo(() => ({ discard: onDiscard }), [onDiscard])
  usePublishMountedRecordActions('inventory_count', records, definitions, context, access, '')
  return { action, context, access }
}

function Headline({ waiting, failed, offline }: { waiting: number; failed: number; offline: boolean }) {
  const { t } = useTranslation('inventory')
  const parts = [
    offline ? t('inventoryCounts.queue.offline') : null,
    waiting === 0 ? null : t(offline ? 'inventoryCounts.queue.waiting' : 'inventoryCounts.queue.sending', { count: waiting }),
    failed === 0 ? null : t('inventoryCounts.queue.failed', { count: failed }),
  ]
  return <p className="font-medium">{parts.filter(Boolean).join(' · ')}</p>
}

/** "No connection, 3 quantities waiting": what is only on this device, and what the server refused (AUT-3167). */
export function InventoryCountEntryQueueNotice({ countId, items, offline, onDiscard }: NoticeProps) {
  const { t } = useTranslation('inventory')
  const { action, context, access } = useDiscardActions({ countId, items, onDiscard })
  if (!offline && items.length === 0) return null
  const failed = items.filter((entry) => entry.error).length
  return (
    <div className="space-y-2 rounded-md border border-warning bg-muted/40 p-3 text-sm" role="status" data-testid="inventory-count-queue">
      <div className="flex items-center gap-1.5">
        <Headline waiting={items.length - failed} failed={failed} offline={offline} />
        <InfoHint label={t('inventoryCounts.queue.waitingHintLabel')}>{t('inventoryCounts.queue.waitingHint')}</InfoHint>
      </div>
      {items.length === 0 ? null : (
        <ul className="divide-y divide-border">
          {items.map((entry) => (
            <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 py-1" data-testid="inventory-count-queue-item">
              <span className="min-w-0">
                {entry.sku} @ {entry.locationCode} · <EntryStatus entry={entry} />
              </span>
              {entry.error ? (
                <RegistryActionButton action={action} record={entry} runContext={context} access={access} variant="outline" showIcon={false} className="min-h-11" />
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
