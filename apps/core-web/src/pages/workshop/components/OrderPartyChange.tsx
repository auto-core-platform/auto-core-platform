import { useCallback, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { usePartyChangeStatus, type PartyChangeStatus } from '@/api/workshop-party-change'
import type { WorkshopOrder } from '@/api/types'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { TitledDialog } from '@/components/ui/titled-dialog'
import { canUpdateWorkshopOrder } from '@/features/actions/action-role-predicates'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { createOrderPartyChangeAction, type OrderParty } from '@/features/actions/work-order-party-actions'
import { OrderPartyChangeForm } from './OrderPartyChangeForm'
import { FACT_EDIT_BUTTON } from './order-fact-layout'

function lockReason(status: PartyChangeStatus, party: OrderParty) {
  if (status.block) return status.block
  return party === 'vehicle' && status.vehicleBlocked ? 'VEHICLE_RECORDS' : null
}

type Props = { order: WorkshopOrder; party: OrderParty }

function PartyChangeControl({ order, party, status }: Props & { status: PartyChangeStatus }) {
  const { t } = useTranslation('workshop')
  const access = useActionAccess()
  const reasonId = useId()
  const [open, setOpen] = useState(false)
  const action = useMemo(() => createOrderPartyChangeAction(t, party), [t, party])
  const record = useMemo(() => ({ id: order.id }), [order.id])
  const openDialog = useCallback(() => setOpen(true), [])
  const context = useMemo(() => ({ openDialog }), [openDialog])
  const lock = lockReason(status, party)
  const definitions = useMemo(() => (lock ? [] : [action]), [lock, action])
  usePublishCurrentRecordActions('workshop_order', record, definitions, context, access, order.order_number ?? order.id)
  const reason = lock ? t(`orderPartyChange.block.${lock}`) : null
  const Icon = action.icon
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        className={FACT_EDIT_BUTTON}
        data-action-id={action.id}
        aria-label={action.label}
        aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
        disabled={Boolean(lock)}
        onClick={openDialog}
      >
        {Icon ? <Icon className="size-3.5" aria-hidden="true" /> : null}
      </Button>
      <DisabledReason id={reasonId} reason={reason} className="basis-full font-normal" />
      {open && !lock ? (
        <TitledDialog open onClose={() => setOpen(false)} title={action.label}>
          <OrderPartyChangeForm order={order} party={party} onDone={() => setOpen(false)} />
        </TitledDialog>
      ) : null}
    </>
  )
}

/** The pencil beside customer or vehicle: corrects a wrong pick while nothing is signed, sent or invoiced. */
export function OrderPartyChange({ order, party }: Props) {
  const access = useAccess()
  const allowed = canUpdateWorkshopOrder(access)
  const { data: status } = usePartyChangeStatus(order.id, allowed)
  if (!allowed || !status?.available) return null
  return <PartyChangeControl order={order} party={party} status={status} />
}
