import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { useUpdateWorkshopOrder } from '@/api/workshop'
import type { WorkshopOrder } from '@/api/types'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { BookingVehiclePicker } from '@/components/workshop/BookingVehiclePicker'
import { EstimateCustomerPicker } from '@/components/workshop/EstimateCustomerPicker'
import { PayerBlockNotice } from '@/components/workshop/PayerBlockNotice'
import type { OrderParty } from '@/features/actions/work-order-party-actions'
import { useSecondOrderWarning, type SecondOrderConflict } from '@/features/workshop/second-order'
import { usePayerBlock, type PayerBlock } from '@/features/workshop/use-payer-block'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { getErrorMessage } from '@/lib/error-utils'
import { usePartyPick, type PartyPick } from './use-party-pick'

function PartyPicker({ party, value, onChange }: { party: OrderParty; value: PartyPick | null; onChange: (next: PartyPick | null) => void }) {
  const { t } = useTranslation('workshop')
  if (party === 'customer') {
    return (
      <EstimateCustomerPicker
        customerId={value?.id ?? ''}
        customerName={value?.label ?? ''}
        onChange={(next) => onChange(next && { id: next.id, label: next.name })}
        emptyLabel={t('orderPartyChange.chooseCustomer')}
      />
    )
  }
  return (
    <div className="space-y-2">
      <BookingVehiclePicker selectedId={value?.id ?? null} onPick={onChange} />
      {value ? <p className="font-medium" data-testid="party-change-vehicle">{value.label}</p> : null}
    </div>
  )
}

function OpenOrderWarning({ warning }: { warning: SecondOrderConflict | null }) {
  const { t } = useTranslation('workshop')
  if (!warning) return null
  return (
    <div role="alert" className="text-sm text-warning">
      <p>{t('orderPartyChange.openOrder', { orderNumber: warning.orderNumber })}</p>
      <Link className="inline-flex min-h-11 items-center underline" to={APP_ROUTE_PATHS.workshopOrderDetail.replace(':id', warning.orderId)}>
        {t('orderPartyChange.openOrderLink')}
      </Link>
    </div>
  )
}

function submitLabel(block: PayerBlock, asks: boolean) {
  if (block.refusal) return 'orderPartyChange.exception' as const
  return asks ? ('orderPartyChange.confirm' as const) : ('orderPartyChange.save' as const)
}

/** Picks the new customer or vehicle; asks before an unusual choice (not the holder, car with an open order). */
export function OrderPartyChangeForm({ order, party, onDone }: { order: WorkshopOrder; party: OrderParty; onDone: () => void }) {
  const { t } = useTranslation('workshop')
  const update = useUpdateWorkshopOrder()
  const [value, setValue] = useState<PartyPick | null>(null)
  const openOrder = useSecondOrderWarning(value?.id ?? '')
  const payerBlock = usePayerBlock(value?.id ?? '')
  const pick = usePartyPick(order, party, value)
  const reason = pick.reasonKey ? t(pick.reasonKey) : null
  const reasonId = 'party-change-reason'

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!value || reason) return
    openOrder.confirm()
    try {
      await update.mutateAsync({
        id: order.id,
        ...(party === 'customer' ? { customerId: value.id } : { vehicleId: value.id }),
        ...openOrder.payload(),
        ...payerBlock.override.payloadFor(payerBlock.needsException),
      })
      toast.success(t('orderPartyChange.saved'))
      onDone()
    } catch (error: unknown) {
      if (openOrder.capture(error) || payerBlock.capture(error)) return
      toast.error(getErrorMessage(error, t('orderPartyChange.failed')))
    }
  }

  const exceptionMissing = payerBlock.refusal !== null && !payerBlock.override.overrideEnabled
  return (
    <form className="space-y-3" onSubmit={(event) => void submit(event)}>
      <PartyPicker party={party} value={value} onChange={setValue} />
      {pick.notHolder ? <p role="status" className="text-sm text-warning">{t('orderPartyChange.notHolder')}</p> : null}
      <OpenOrderWarning warning={openOrder.warning} />
      <PayerBlockNotice block={payerBlock} offerPicker={false} />
      <div className="flex flex-col items-end gap-1">
        <div className="flex gap-2">
          <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" onClick={onDone}>
            {t('orderPartyChange.cancel')}
          </Button>
          <Button
            type="submit"
            className="min-h-11"
            disabled={Boolean(reason) || update.isPending || exceptionMissing}
            aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
          >
            {t(submitLabel(payerBlock, pick.notHolder || openOrder.warning !== null))}
          </Button>
        </div>
        <DisabledReason id={reasonId} reason={reason} />
      </div>
    </form>
  )
}
