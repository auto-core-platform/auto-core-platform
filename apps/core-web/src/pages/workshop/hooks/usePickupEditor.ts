import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { fetchLatestWorkshopOrder, useUpdateWorkshopOrder } from '@/api/workshop'
import type { WorkshopOrder } from '@/api/types'
import { toLocalDateTimeValue } from '@/features/workshop/intake-commitments'
import { getErrorCode, getPermissionAwareErrorMessage } from '@/lib/error-utils'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import { ORDER_FIELD_STALE_CODE, readOrderField } from '../order-field-conflict'
import { isOrderOnScreen } from '../order-field-conflict-store'
import { useReportOrderFieldConflict } from './useReportOrderFieldConflict'

/**
 * Draft of the pickup promise. A save that hits somebody else's change keeps the own input and reports the new value;
 * saving again then overwrites it knowingly (AUT-4018).
 */
export function usePickupEditor(order: Pick<WorkshopOrder, 'id' | 'order_number'>, current: string | null) {
  const orderId = order.id
  const report = useReportOrderFieldConflict(order)
  const { t } = useTranslation('workshop')
  const updateOrder = useUpdateWorkshopOrder()
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState('')
  const [theirs, setTheirs] = useState<{ value: string | null } | null>(null)
  const known = useRef(current)
  // Read after the request: the popover may be closed by then.
  const openRef = useRef(false)

  const changeOpen = (next: boolean) => {
    if (next) {
      setValue(toLocalDateTimeValue(current, DEFAULT_TIME_ZONE))
      setTheirs(null)
      known.current = current
    }
    openRef.current = next
    setOpen(next)
  }

  const reportFailure = async (error: unknown, mine: string | null) => {
    if (getErrorCode(error) !== ORDER_FIELD_STALE_CODE) {
      toast.error(getPermissionAwareErrorMessage(error, t('orderHeader.pickup.saveFailed')))
      return
    }
    try {
      const latest = await fetchLatestWorkshopOrder(orderId)
      const stored = readOrderField(latest, 'pickupPromisedAt')
      // Without an open editor (closed, or the page left) the own input moves to the conflict dialog.
      if (!openRef.current || !isOrderOnScreen(orderId)) {
        if (stored !== mine) report({ field: 'pickupPromisedAt', base: known.current, mine, theirs: stored })
        return
      }
      known.current = stored
      setTheirs({ value: stored })
    } catch {
      toast.error(t('orderHeader.pickup.saveFailed'))
    }
  }

  const save = async (pickupPromisedAt: string | null) => {
    try {
      await updateOrder.mutateAsync({ id: orderId, pickupPromisedAt, expectedPickupPromisedAt: known.current })
      changeOpen(false)
    } catch (error: unknown) {
      await reportFailure(error, pickupPromisedAt)
    }
  }

  return { open, changeOpen, value, setValue, theirs, save, isPending: updateOrder.isPending }
}
