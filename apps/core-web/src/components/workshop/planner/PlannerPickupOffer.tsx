import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarCheck } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useUpdateWorkshopOrder, workshopKeys, workshopOrderDetailQueryOptions } from '@/api/workshop'
import { Button } from '@/components/ui/button'
import { getPermissionAwareErrorMessage } from '@/lib/error-utils'
import { formatDateTime } from '@/lib/format/display'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import { suggestedPickup } from './planner-pickup-offer'
import type { RescheduleNoticeTarget } from './planner-reschedule-notice'

/** The order's promise against its saved end, read fresh after the move. */
function usePromiseCheck(orderId: string) {
  const query = useQuery({ ...workshopOrderDetailQueryOptions(orderId), staleTime: 0 })
  const order = query.isFetchedAfterMount ? query.data : undefined
  const promised = order?.pickup_promised_at ? new Date(order.pickup_promised_at).toISOString() : null
  const suggestion =
    promised && order?.scheduledEndAt ? suggestedPickup(promised, order.scheduledEndAt, DEFAULT_TIME_ZONE) : null
  return { failed: query.isError, promised, suggestion }
}

/** "Pickup was promised for …, new: …?" inside "Kunde informieren", taken over with one click (AUT-4146). */
export function PlannerPickupOffer({
  target,
  disabled,
  onSaving,
}: {
  target: RescheduleNoticeTarget
  disabled: boolean
  /** Holds the dialog's other choices back, so no email goes out with the old time. */
  onSaving: (saving: boolean) => void
}) {
  const { t } = useTranslation('workshop')
  const { failed, promised, suggestion } = usePromiseCheck(target.orderId)
  const update = useUpdateWorkshopOrder()
  const queryClient = useQueryClient()
  const [adopted, setAdopted] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const adopt = async (previous: string, next: string) => {
    setError(null)
    onSaving(true)
    try {
      await update.mutateAsync({ id: target.orderId, pickupPromisedAt: next, expectedPickupPromisedAt: previous })
      target.move?.recordPickup({ previous, adopted: next })
      setAdopted(next)
      // An opened "Mail anzeigen" must show the new time.
      void queryClient.invalidateQueries({ queryKey: [...workshopKeys.all, 'appointment-mail-preview'] })
    } catch (failure: unknown) {
      setError(getPermissionAwareErrorMessage(failure, t('orderHeader.pickup.saveFailed')))
    } finally {
      onSaving(false)
    }
  }

  if (adopted) {
    return (
      <p className="mb-3 text-sm font-medium" role="status" data-testid="planner-pickup-adopted">
        {t('planner.rescheduleNotice.pickup.adopted', { time: formatDateTime(adopted) })}
      </p>
    )
  }
  if (failed) {
    return (
      <p className="text-sm text-destructive" role="alert" data-testid="planner-pickup-unknown">
        {t('planner.rescheduleNotice.pickup.loadFailed')}
      </p>
    )
  }
  if (!promised || !suggestion) return null
  return (
    <div className="mb-3 space-y-2 rounded-md border border-warning/50 p-3" data-testid="planner-pickup-offer">
      <p className="text-sm font-medium">
        {t('planner.rescheduleNotice.pickup.question', {
          previous: formatDateTime(promised),
          next: formatDateTime(suggestion),
        })}
      </p>
      {error ? (
        <p className="text-sm text-destructive" role="alert" data-testid="planner-pickup-error">
          {error}
        </p>
      ) : null}
      <Button
        variant="outline"
        className="min-h-11 w-full"
        disabled={disabled}
        onClick={() => void adopt(promised, suggestion)}
      >
        <CalendarCheck className="size-4" aria-hidden />
        {t('planner.rescheduleNotice.pickup.adopt')}
      </Button>
    </div>
  )
}
