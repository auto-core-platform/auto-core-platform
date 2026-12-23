import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { can } from '@/access/access'
import type { TyreSet } from '@/api/tyre-storage'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createTyreOutboundRemoveAction } from '@/features/actions/tyre-set-row-actions'
import { InfoHint } from '@/components/ui/info-hint'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useTyreOutboundPanel } from './use-tyre-outbound-panel'
import type { SwapOrder } from './use-tyre-swap'
import { TyreOwnerWarning } from './TyreOwnerWarning'
import { tyreOwnerNotice } from './tyre-owner'

type Props = { orderId: string; customerId: string; sets: readonly TyreSet[] }

function setLine(set: Pick<TyreSet, 'label'> & { locationCode?: string | null; binLabel?: string | null }) {
  const place = [set.locationCode, set.binLabel].filter(Boolean).join(' · ')
  return place ? `${set.label} · ${place}` : set.label
}

type Panel = ReturnType<typeof useTyreOutboundPanel>

function OutboundChoice({ stored, panel, orderId }: { stored: readonly TyreSet[]; panel: Panel; orderId: string }) {
  const { t } = useTranslation('inventory')
  const access = useAccess()
  const { current, pending, run, triggerRef } = panel
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select value={current?.set?.tyreSetId ?? ''} onValueChange={(id) => run(id)} disabled={!current || pending}>
        <SelectTrigger ref={triggerRef} aria-label={t('tyreStorage.outbound.title')} className="min-h-11 w-full sm:w-72">
          <SelectValue placeholder={t('tyreStorage.outbound.choose')} />
        </SelectTrigger>
        <SelectContent>
          {stored.map((set) => <SelectItem key={set.id} value={set.id}>{setLine(set)}</SelectItem>)}
        </SelectContent>
      </Select>
      {current?.set ? (
        <RegistryActionButton
          className="min-h-11 sm:min-h-9"
          size="sm"
          variant="outline"
          disabled={pending}
          action={createTyreOutboundRemoveAction(t('tyreStorage.outbound.remove'))}
          record={{ orderId, bookable: true }}
          runContext={{ navigate: () => undefined, page: { run: () => run(null) } }}
          access={access}
          showIcon={false}
        />
      ) : null}
    </div>
  )
}

function OutboundProblem({ current }: { current: Panel['current'] }) {
  const { t } = useTranslation('inventory')
  if (current?.state === 'CONFLICT') {
    const orders = current.competingOrders.map((o) => o.orderNumber).join(', ')
    return <p data-testid="tyre-outbound-state" data-state="CONFLICT" className="text-sm text-destructive">{t('tyreStorage.outbound.conflict', { orders })}</p>
  }
  if (current?.state === 'SET_UNAVAILABLE') {
    return <p data-testid="tyre-outbound-state" data-state="SET_UNAVAILABLE" className="text-sm text-destructive">{t('tyreStorage.outbound.unavailable')}</p>
  }
  if (current?.state === 'FULFILLED') {
    return <p data-testid="tyre-outbound-state" data-state="FULFILLED" className="text-sm text-muted-foreground">{t('tyreStorage.outbound.fulfilled')}</p>
  }
  return null
}

/** Outgoing set of a booked order: only this explicit choice makes the set pickable on the day (AUT-2440). */
function TyreOutboundAssignmentForOrder({ orderId, customerId, sets }: Props) {
  const { t } = useTranslation('inventory')
  const panel = useTyreOutboundPanel(orderId)
  const stored = sets.filter((set) => set.status === 'IN_STORAGE')
  if (panel.loadFailed) {
    return <p role="alert" className="text-sm text-destructive">{t('tyreStorage.outbound.loadFailed')}</p>
  }
  const empty = stored.length === 0 && !panel.current?.set
  return (
    <section className="space-y-2" data-testid="tyre-outbound">
      <div className="flex items-center gap-1">
        <h3 className="text-sm font-medium text-foreground">{t('tyreStorage.outbound.title')}</h3>
        <InfoHint label={t('tyreStorage.outbound.hintLabel')}>{t('tyreStorage.outbound.note')}</InfoHint>
      </div>
      {empty ? (
        <p className="text-sm text-muted-foreground">{t('tyreStorage.outbound.noStored')}</p>
      ) : (
        <OutboundChoice stored={stored} panel={panel} orderId={orderId} />
      )}
      <TyreOwnerWarning notice={tyreOwnerNotice(sets.find((set) => set.id === panel.current?.set?.tyreSetId), customerId)} />
      <OutboundProblem current={panel.current} />
    </section>
  )
}

export function TyreOutboundAssignment({ order, sets }: { order?: SwapOrder; sets: readonly TyreSet[] }) {
  const access = useAccess()
  const allowed = Boolean(order?.bookable) && can(access, 'tyre.set.check_out')
  return order && allowed ? <TyreOutboundAssignmentForOrder orderId={order.id} customerId={order.customerId} sets={sets} /> : null
}
