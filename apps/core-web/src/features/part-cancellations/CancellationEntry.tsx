import { useCallback, useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { can } from '@/access/access'
import {
  useDecidePartCancellation,
  useRequestCancellation,
  type PartCancellation,
} from '@/api/part-cancellations'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import {
  createPartCancellationConfirmedAction,
  createPartCancellationDoneAction,
  createPartCancellationDropDraftAction,
  createPartCancellationKeepAction,
  createPartCancellationReassignAction,
  createPartCancellationRefusedAction,
  createPartCancellationRequestAction,
  createPartCancellationReturnAction,
} from '@/features/actions/part-cancellation-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/format'
import { useQuantityWithUnit } from '@/lib/inventory-unit'
import { AnswerCancellationForm } from './AnswerCancellationForm'
import { CancellationButton } from './CancellationButton'
import { ReassignForm } from './ReassignForm'
import { RequestCancellationForm } from './RequestCancellationDialog'
import { useCancellationTexts } from './use-cancellation-texts'

type OpenForm = 'request' | 'reassign' | 'confirmed' | 'refused' | null

const FORM_TITLE = {
  request: 'partCancellation.requestTitle',
  reassign: 'partCancellation.reassignTitle',
  confirmed: 'partCancellation.confirmedTitle',
  refused: 'partCancellation.refusedTitle',
} as const

const ORIGIN_PATH = { WORKSHOP: '/workshop/orders/', COUNTER: '/sales-orders/' } as const

interface ActionProps {
  entry: PartCancellation
  open: (form: OpenForm) => void
}

function useQuickActions(entry: PartCancellation) {
  const { t } = useCancellationTexts()
  const decide = useDecidePartCancellation()
  const request = useRequestCancellation()
  const { mutate } = decide
  const id = entry.purchaseOrderItemId
  const onError = useCallback((error: unknown) => toast.error(getErrorMessage(error, t('partCancellation.saveFailed'))), [t])
  return {
    pending: decide.isPending || request.isPending,
    keep: useCallback(() => mutate({ id, decision: 'KEEP_STOCK' }, { onError }), [id, mutate, onError]),
    returnLater: useCallback(() => mutate({ id, decision: 'RETURN_AFTER_ARRIVAL' }, { onError }), [id, mutate, onError]),
    done: useCallback(() => mutate({ id, decision: 'ACKNOWLEDGE' }, { onError }), [id, mutate, onError]),
    // A draft the supplier never saw is changed at once; the channel is not used.
    dropDraft: () => request.mutate({ id, channel: 'PHONE' }, { onError }),
  }
}

/** Not decided yet: cancel, keep for stock, use for another job or return after arrival. */
function OpenActions({ entry, open }: ActionProps) {
  const quick = useQuickActions(entry)
  const subject = { id: entry.purchaseOrderItemId, name: entry.partName }
  const shared = { subject, enabled: !quick.pending }
  return (
    <>
      {entry.sent ? (
        <CancellationButton {...shared} createAction={createPartCancellationRequestAction} variant="default" onRun={() => open('request')} />
      ) : (
        <CancellationButton {...shared} createAction={createPartCancellationDropDraftAction} variant="default" onRun={quick.dropDraft} />
      )}
      {entry.abandoned ? (
        <>
          <CancellationButton {...shared} createAction={createPartCancellationKeepAction} variant="outline" onRun={quick.keep} />
          <CancellationButton {...shared} createAction={createPartCancellationReassignAction} variant="outline" onRun={() => open('reassign')} />
          <CancellationButton {...shared} createAction={createPartCancellationReturnAction} variant="outline" onRun={quick.returnLater} />
        </>
      ) : null}
    </>
  )
}

function AnswerActions({ entry, open }: ActionProps) {
  const subject = { id: entry.purchaseOrderItemId, name: entry.partName }
  return (
    <>
      <CancellationButton subject={subject} createAction={createPartCancellationConfirmedAction} variant="default" onRun={() => open('confirmed')} />
      <CancellationButton subject={subject} createAction={createPartCancellationRefusedAction} variant="outline" onRun={() => open('refused')} />
    </>
  )
}

function DoneAction({ entry }: ActionProps) {
  const quick = useQuickActions(entry)
  return (
    <CancellationButton
      subject={{ id: entry.purchaseOrderItemId, name: entry.partName }}
      createAction={createPartCancellationDoneAction}
      variant="outline"
      enabled={!quick.pending}
      onRun={quick.done}
    />
  )
}

const ACTIONS: Partial<Record<PartCancellation['state'], (props: ActionProps) => React.ReactNode>> = {
  OPEN: OpenActions,
  REQUESTED: AnswerActions,
  ARRIVED: DoneAction,
  REFUSED: DoneAction,
  RETURN_AFTER_ARRIVAL: DoneAction,
}

/** What the parts department still has to know about where the request stands. */
function EntryStatus({ entry }: { entry: PartCancellation }) {
  const { t } = useCancellationTexts()
  if (entry.state === 'ARRIVED' || entry.state === 'REFUSED') {
    return <p className="text-sm font-medium" role="status">{t(`partCancellation.hint.${entry.state}`)}</p>
  }
  if (entry.state === 'OPEN') return entry.wish ? <p className="text-sm">{t(`partCancellation.wish.${entry.wish}`)}</p> : null
  if (entry.state !== 'REQUESTED' || !entry.channel) return null
  const via = t(`partCancellation.channel.${entry.channel}`)
  return <p className="text-sm text-muted-foreground">{[via, entry.contactName].filter(Boolean).join(' · ')}</p>
}

/** Why the line was cancelled (AUT-3293) and the supplier's costs, a note only. */
function EntryNotes({ entry }: { entry: PartCancellation }) {
  const { t } = useCancellationTexts()
  const amount = entry.costAmount ? formatCurrency(Number(entry.costAmount)) : null
  const parts = [amount, entry.costNote].filter(Boolean)
  const lines = [
    parts.length > 0 ? `${t('partCancellation.costs')}: ${parts.join(' · ')}` : null,
    entry.reason ? t('partCancellation.reasonShown', { reason: entry.reason }) : null,
  ].filter(Boolean)
  return lines.map((line) => (
    <p key={line} className="break-words text-sm text-muted-foreground">
      {line}
    </p>
  ))
}

/** One supplier line: what it is, where its cancellation stands and what can be done now. */
export function CancellationEntry({ entry, showOrder = true }: { entry: PartCancellation; showOrder?: boolean }) {
  const { t } = useCancellationTexts()
  const access = useAccess()
  const quantityWithUnit = useQuantityWithUnit()
  const [form, setForm] = useState<OpenForm>(null)
  const close = () => setForm(null)
  const Actions = can(access, 'parts.requisition.purchase') ? ACTIONS[entry.state] : undefined

  return (
    <li className="space-y-2 py-3" data-testid="part-cancellation">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 break-words font-medium">
          {quantityWithUnit(Number(entry.quantity), entry.unit || 'pcs')} · {entry.sku} · {entry.partName}
        </span>
        {entry.state !== 'OPEN' ? <Badge variant="outline">{t(`partCancellation.state.${entry.state}`)}</Badge> : null}
      </div>
      <div className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
        <span className="min-w-0 break-words">{entry.vendorName}</span>
        {showOrder ? (
          <Link to={`/purchase-orders/${entry.purchaseOrderId}`} className="inline-flex min-h-11 items-center text-primary hover:underline">
            {entry.purchaseOrderNumber}
          </Link>
        ) : null}
        {entry.origin ? (
          <Link to={`${ORIGIN_PATH[entry.origin.type]}${entry.origin.id}`} className="inline-flex min-h-11 items-center text-primary hover:underline">
            {entry.origin.number}
          </Link>
        ) : null}
      </div>
      <EntryStatus entry={entry} />
      <EntryNotes entry={entry} />
      {Actions ? (
        <div className="flex flex-wrap items-start gap-2">
          <Actions entry={entry} open={setForm} />
        </div>
      ) : null}
      <Dialog open={form !== null} onOpenChange={(next) => !next && close()}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{form ? t(FORM_TITLE[form]) : null}</DialogTitle>
          </DialogHeader>
          {form === 'request' ? <RequestCancellationForm entry={entry} onDone={close} /> : null}
          {form === 'reassign' ? <ReassignForm entry={entry} onDone={close} /> : null}
          {form === 'confirmed' ? <AnswerCancellationForm entry={entry} answer="CONFIRMED" onDone={close} /> : null}
          {form === 'refused' ? <AnswerCancellationForm entry={entry} answer="REFUSED" onDone={close} /> : null}
        </DialogContent>
      </Dialog>
    </li>
  )
}
