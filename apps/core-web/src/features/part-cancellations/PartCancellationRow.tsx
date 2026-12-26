import { useCallback, useMemo } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import {
  useClosePartCancellation,
  useDecidePartCancellation,
  type PartCancelDecision,
  type PartCancellationEntry,
} from '@/api/part-cancellations'
import { Badge } from '@/components/ui/badge'
import { RunActionButton } from '@/features/actions/RunActionButton'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency, formatIsoDateOnly } from '@/lib/format/display'
import { useQuantityWithUnit } from '@/lib/inventory-unit'
import type { SupplierAnswer } from './AnswerDialog'
import { usePartCancelTexts } from './use-part-cancel-texts'

export type RowDialogs = {
  onRequest: (entry: PartCancellationEntry) => void
  onReassign: (entry: PartCancellationEntry) => void
  onAnswer: (entry: PartCancellationEntry, answer: SupplierAnswer) => void
}

const LINK_CLASS = 'inline-flex min-h-11 items-center text-primary hover:underline'

function EntryBadges({ entry }: { entry: PartCancellationEntry }) {
  const { t } = usePartCancelTexts()
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="break-words font-medium">{entry.partLabel}</span>
      {entry.state !== 'NONE' && entry.state !== 'OPEN' ? (
        <Badge variant={entry.state === 'ARRIVED' ? 'destructive' : 'outline'}>{t(`partCancel.state.${entry.state}`)}</Badge>
      ) : null}
      {entry.wish ? <Badge variant="secondary">{t(`partCancel.wish.${entry.wish}`)}</Badge> : null}
    </div>
  )
}

function SourceLink({ entry }: { entry: PartCancellationEntry }) {
  if (!entry.sourceId || !entry.sourceNumber) return null
  const path = entry.sourceType === 'WORKSHOP' ? '/workshop/orders' : '/sales-orders'
  return (
    <>
      {' · '}
      <Link to={`${path}/${entry.sourceId}`} className={LINK_CLASS}>
        {entry.sourceNumber}
      </Link>
    </>
  )
}

function CostLine({ entry }: { entry: PartCancellationEntry }) {
  const { t } = usePartCancelTexts()
  if (entry.costAmount == null && !entry.costNote) return null
  const parts = [entry.costAmount != null ? formatCurrency(Number(entry.costAmount)) : null, entry.costNote]
  return (
    <div className="text-sm">
      {t('partCancel.costLabel')}: {parts.filter(Boolean).join(' · ')}
    </div>
  )
}

function EntryFacts({ entry }: { entry: PartCancellationEntry }) {
  const { t } = usePartCancelTexts()
  const quantityWithUnit = useQuantityWithUnit()
  return (
    <div className="min-w-0 space-y-1">
      <EntryBadges entry={entry} />
      <div className="text-sm text-muted-foreground">
        {quantityWithUnit(Number(entry.quantity), entry.unit)} · {entry.supplierName} ·{' '}
        <Link to={`/purchase-orders/${entry.purchaseOrderId}`} className={LINK_CLASS}>
          {entry.purchaseOrderNumber}
        </Link>
        <SourceLink entry={entry} />
        {entry.expectedDate ? ` · ${t('partCancel.expected', { date: formatIsoDateOnly(entry.expectedDate) })}` : ''}
        {entry.method === 'PHONE' && entry.contactName ? ` · ${t('partCancel.calledWith', { name: entry.contactName })}` : ''}
      </div>
      <CostLine entry={entry} />
    </div>
  )
}

type ButtonKey = 'request' | 'remove' | 'keepStock' | 'reassign' | 'returnAfterArrival' | 'confirm' | 'reject' | 'close'

const OPEN_FOLLOW_UPS: ButtonKey[] = ['keepStock', 'reassign', 'returnAfterArrival']

/** The buttons of a state; the first one is the main step. */
function buttonKeys(entry: PartCancellationEntry): ButtonKey[] {
  const cancel: ButtonKey = entry.orderSent ? 'request' : 'remove'
  const byState: Record<PartCancellationEntry['state'], ButtonKey[]> = {
    OPEN: [cancel, ...OPEN_FOLLOW_UPS],
    NONE: entry.orderSent ? [cancel] : [],
    REQUESTED: ['confirm', 'reject'],
    ARRIVED: ['close'],
    REJECTED: ['close'],
    RETURN: ['close'],
    CONFIRMED: [],
  }
  return byState[entry.state]
}

const PRIMARY_KEYS = new Set<ButtonKey>(['request', 'remove', 'confirm'])

function useButtonRuns(entry: PartCancellationEntry, itemId: string, dialogs: RowDialogs) {
  const { t } = usePartCancelTexts()
  const decide = useDecidePartCancellation()
  const close = useClosePartCancellation()
  const onError = useCallback((error: unknown) => toast.error(getErrorMessage(error, t('partCancel.saveFailed'))), [t])
  const choose = (decision: PartCancelDecision) => () => decide.mutate({ id: itemId, decision }, { onError })
  const runs: Record<ButtonKey, () => void> = {
    request: () => dialogs.onRequest(entry),
    remove: choose('CANCEL'),
    keepStock: choose('KEEP_STOCK'),
    reassign: () => dialogs.onReassign(entry),
    returnAfterArrival: choose('RETURN'),
    confirm: () => dialogs.onAnswer(entry, 'CONFIRMED'),
    reject: () => dialogs.onAnswer(entry, 'REJECTED'),
    close: () => close.mutate(itemId, { onError }),
  }
  return { runs, busy: decide.isPending || close.isPending }
}

function Buttons({ entry, itemId, ...dialogs }: { entry: PartCancellationEntry; itemId: string } & RowDialogs) {
  const { actions } = usePartCancelTexts()
  const { runs, busy } = useButtonRuns(entry, itemId, dialogs)
  const subject = useMemo(() => ({ id: itemId, name: entry.partLabel }), [itemId, entry.partLabel])
  return (
    <>
      {buttonKeys(entry).map((key) => (
        <RunActionButton
          key={key}
          action={actions[key]}
          subject={subject}
          variant={PRIMARY_KEYS.has(key) ? 'default' : 'outline'}
          enabled={!busy}
          onRun={runs[key]}
        />
      ))}
    </>
  )
}

/** One part on order that the parts department has to act on. */
export function PartCancellationRow({ entry, ...dialogs }: { entry: PartCancellationEntry } & RowDialogs) {
  return (
    <li className="space-y-2 py-3" data-testid="part-cancellation-row">
      <EntryFacts entry={entry} />
      {entry.purchaseOrderItemId ? (
        <div className="flex flex-wrap gap-2">
          <Buttons entry={entry} itemId={entry.purchaseOrderItemId} {...dialogs} />
        </div>
      ) : null}
    </li>
  )
}
