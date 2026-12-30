import { useEffect, useEffectEvent, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { workshopKeys, workshopOrderDetailQueryOptions } from '@/api/workshop'
import { workshopCommunicationKeys } from '@/api/workshop-communications'
import {
  useRecordRescheduleNotice,
  useRescheduleNoticeStatus,
  type RescheduleNoticeDecision,
} from '@/api/workshop-reschedule-notice'
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'
import { formatDateTime } from '@/lib/format/display'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import { suggestedPickup } from './planner-pickup-offer'
import type { PlannerMove, RescheduleNoticeTarget } from './planner-reschedule-notice'

// Both mean there is nothing left to tell the customer: a refresh drops the marker.
const SETTLED_CODES = ['RESCHEDULE_NOTICE_NOT_PENDING', 'RESCHEDULE_NOTICE_NOT_SCHEDULED']

/**
 * Loads what there is to tell. With nothing left (the move is back on the told time) the dialog never opens
 * (AUT-4147). A failed load still opens it with all three choices; the server checks each one.
 */
function useOpenCase(target: RescheduleNoticeTarget | null, onNothing: (shown: RescheduleNoticeTarget) => void) {
  const query = useRescheduleNoticeStatus(target?.orderId ?? null)
  // Only an answer to this opening counts, never one left over from an earlier one.
  const answer = query.isFetchedAfterMount ? query : undefined
  const nothing = answer?.data?.pending === false
  const settle = useEffectEvent(onNothing)
  useEffect(() => {
    if (target && nothing) settle(target)
  }, [target, nothing])
  return {
    open: target !== null && answer !== undefined && !nothing,
    status: answer?.data?.pending ? answer.data : undefined,
  }
}

/**
 * A dialog that never opens offers no new pickup time, so a promise the appointment now ends after is named in a
 * warning instead (AUT-4146): back on the told start, a longer slot can still miss it.
 */
function useMissedPickupWarning() {
  const { t } = useTranslation('workshop')
  const queryClient = useQueryClient()
  return async (orderId: string) => {
    try {
      const order = await queryClient.fetchQuery({ ...workshopOrderDetailQueryOptions(orderId), staleTime: 0 })
      const promised = order?.pickup_promised_at ? new Date(order.pickup_promised_at).toISOString() : null
      if (!promised || !order.scheduledEndAt || !suggestedPickup(promised, order.scheduledEndAt, DEFAULT_TIME_ZONE)) return
      toast.warning(t('planner.extend.afterPickup', { time: formatDateTime(promised) }))
    } catch {
      toast.warning(t('planner.rescheduleNotice.pickup.loadFailed'))
    }
  }
}

/** State and actions of "Kunde informieren". */
export function useRescheduleNoticeDialog(target: RescheduleNoticeTarget | null, onClose: () => void) {
  const { t } = useTranslation('workshop')
  const queryClient = useQueryClient()
  // Kept with the target it happened on: the dialog stays mounted, so the next move must not show it.
  const [failed, setFailed] = useState<{ target: RescheduleNoticeTarget; message: string } | null>(null)
  const error = failed && failed.target === target ? failed.message : null
  const record = useRecordRescheduleNotice()
  const [undoing, setUndoing] = useState(false)
  const [savingPickup, setSavingPickup] = useState(false)
  const busy = record.isPending || undoing || savingPickup
  // Not while an undo or a new pickup time is being saved (AUT-4146).
  const dismissable = !undoing && !savingPickup
  // Kept with its target, like the error: the next case starts with the three choices again.
  const [calling, setCalling] = useState<RescheduleNoticeTarget | null>(null)
  const onTheCall = target !== null && calling === target

  const refresh = (orderId: string) =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: workshopKeys.planner() }),
      queryClient.invalidateQueries({ queryKey: [...workshopKeys.all, 'capacity'] }),
      queryClient.invalidateQueries({ queryKey: workshopCommunicationKeys.order(orderId) }),
      queryClient.invalidateQueries({ queryKey: workshopKeys.detail(orderId) }),
    ])

  const close = () => {
    setFailed(null)
    setCalling(null)
    onClose()
  }

  const warnMissedPickup = useMissedPickupWarning()
  const sayNothingToTell = () => toast.info(t('planner.rescheduleNotice.nothingToTell'))

  // Closed first: no dialog covers the page here, so a late close could drop the dialog of the next move.
  const settleUnopened = (shown: RescheduleNoticeTarget) => {
    close()
    // After a move the "moved" toast already answers; a click on "Kunde informieren" needs its own answer.
    if (!shown.move) sayNothingToTell()
    void warnMissedPickup(shown.orderId)
    void refresh(shown.orderId)
  }
  const { open, status } = useOpenCase(target, settleUnopened)

  const missed = () => {
    toast.info(t('planner.rescheduleNotice.missedKept'))
    close()
  }

  const choose = async (decision: RescheduleNoticeDecision) => {
    if (!target) return
    setFailed(null)
    try {
      await record.mutateAsync({ orderId: target.orderId, decision })
      toast.success(t(`planner.rescheduleNotice.saved.${decision}`))
      await refresh(target.orderId)
      close()
    } catch (failure: unknown) {
      if (SETTLED_CODES.includes(getErrorCode(failure) ?? '')) {
        // The advisor chose something that did not happen: always say so, after a move too.
        sayNothingToTell()
        await refresh(target.orderId)
        close()
        return
      }
      setFailed({ target, message: getErrorMessage(failure, t('planner.rescheduleNotice.error')) })
    }
  }

  // Taking the move back informs nobody: the server clears the pending marker on the old start.
  const undoMove = async (shown: RescheduleNoticeTarget, accepted: PlannerMove) => {
    setFailed(null)
    setUndoing(true)
    const failure = await accepted.undo()
    setUndoing(false)
    if (failure === null) close()
    else setFailed({ target: shown, message: failure })
  }

  const call = () => setCalling(target)

  return { open, status, error, busy, onTheCall, dismissable, setSavingPickup, choose, close, call, missed, undoMove }
}
