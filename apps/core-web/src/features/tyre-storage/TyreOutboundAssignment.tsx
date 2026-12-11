import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { can } from '@/access/access'
import type { TyreSet } from '@/api/tyre-storage'
import { useTyreOutboundChange, useTyreOutboundState, type TyreOutboundState } from '@/api/tyre-outbound'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createTyreOutboundRemoveAction } from '@/features/actions/tyre-set-row-actions'
import { InfoHint } from '@/components/ui/info-hint'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { getErrorMessage } from '@/lib/error-utils'
import type { SwapOrder } from './use-tyre-swap'

type Props = { orderId: string; sets: readonly TyreSet[] }

function setLine(set: Pick<TyreSet, 'label'> & { locationCode?: string | null; binLabel?: string | null }) {
  const place = [set.locationCode, set.binLabel].filter(Boolean).join(' · ')
  return place ? `${set.label} · ${place}` : set.label
}

function stateMessageKey(state: TyreOutboundState['state']) {
  switch (state) {
    case 'ASSIGNED':
      return 'tyreStorage.outbound.ready'
    case 'CONFLICT':
      return 'tyreStorage.outbound.conflict'
    case 'SET_UNAVAILABLE':
      return 'tyreStorage.outbound.unavailable'
    default:
      return 'tyreStorage.outbound.none'
  }
}

/** Outgoing set of a booked order: only this explicit choice makes the set pickable on the day (AUT-2440). */
function TyreOutboundAssignmentForOrder({ orderId, sets }: Props) {
  const { t } = useTranslation('inventory')
  const access = useAccess()
  const state = useTyreOutboundState(orderId, true)
  const change = useTyreOutboundChange(orderId)
  const stored = sets.filter((set) => set.status === 'IN_STORAGE')
  const current = state.data

  const run = (tyreSetId: string | null) =>
    change.mutate(tyreSetId, {
      onSuccess: () => toast.success(tyreSetId === null ? t('tyreStorage.outbound.removed') : t('tyreStorage.outbound.saved')),
      onError: (error) => toast.error(getErrorMessage(error, t('tyreStorage.outbound.failed'))),
    })

  if (state.isError) {
    return <p role="alert" className="text-sm text-destructive">{t('tyreStorage.outbound.loadFailed')}</p>
  }
  return (
    <section className="space-y-2" data-testid="tyre-outbound">
      <div className="flex items-center gap-1">
        <h3 className="text-sm font-medium text-foreground">{t('tyreStorage.outbound.title')}</h3>
        <InfoHint label={t('tyreStorage.outbound.hintLabel')}>{t('tyreStorage.outbound.note')}</InfoHint>
      </div>
      {stored.length === 0 && !current?.set ? (
        <p className="text-sm text-muted-foreground">{t('tyreStorage.outbound.noStored')}</p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Select value={current?.set?.tyreSetId ?? ''} onValueChange={(id) => run(id)} disabled={!current || change.isPending}>
            <SelectTrigger aria-label={t('tyreStorage.outbound.title')} className="min-h-11 w-full sm:w-72">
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
              disabled={change.isPending}
              action={createTyreOutboundRemoveAction(t('tyreStorage.outbound.remove'))}
              record={{ orderId }}
              runContext={{ remove: () => run(null) }}
              access={access}
              showIcon={false}
            />
          ) : null}
        </div>
      )}
      {current ? (
        <p
          data-testid="tyre-outbound-state"
          data-state={current.state}
          className={current.state === 'CONFLICT' || current.state === 'SET_UNAVAILABLE' ? 'text-sm text-destructive' : 'text-sm text-muted-foreground'}
        >
          {t(stateMessageKey(current.state), { orders: current.competingOrders.map((o) => o.orderNumber).join(', ') })}
        </p>
      ) : null}
    </section>
  )
}

export function TyreOutboundAssignment({ order, sets }: { order?: SwapOrder; sets: readonly TyreSet[] }) {
  const access = useAccess()
  const allowed = Boolean(order?.bookable) && can(access, 'tyre.set.check_out')
  return order && allowed ? <TyreOutboundAssignmentForOrder orderId={order.id} sets={sets} /> : null
}
