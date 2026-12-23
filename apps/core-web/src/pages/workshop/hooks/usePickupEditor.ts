import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { fetchLatestWorkshopOrder, useUpdateWorkshopOrder } from '@/api/workshop'
import { toLocalDateTimeValue } from '@/features/workshop/intake-commitments'
import { getErrorCode, getPermissionAwareErrorMessage } from '@/lib/error-utils'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import { ORDER_FIELD_STALE_CODE } from '../order-field-conflict'

/**
 * Draft of the pickup promise. A save that hits somebody else's change keeps the own input and reports the new value;
 * saving again then overwrites it knowingly (AUT-4018).
 */
export function usePickupEditor(orderId: string, current: string | null) {
  const { t } = useTranslation('workshop')
  const updateOrder = useUpdateWorkshopOrder()
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState('')
  const [theirs, setTheirs] = useState<{ value: string | null } | null>(null)
  const known = useRef(current)

  const changeOpen = (next: boolean) => {
    if (next) {
      setValue(toLocalDateTimeValue(current, DEFAULT_TIME_ZONE))
      setTheirs(null)
      known.current = current
    }
    setOpen(next)
  }

  const reportFailure = async (error: unknown) => {
    if (getErrorCode(error) !== ORDER_FIELD_STALE_CODE) {
      toast.error(getPermissionAwareErrorMessage(error, t('orderHeader.pickup.saveFailed')))
      return
    }
    try {
      const latest = await fetchLatestWorkshopOrder(orderId)
      known.current = latest.pickup_promised_at ? String(latest.pickup_promised_at) : null
      setTheirs({ value: known.current })
    } catch {
      toast.error(t('orderHeader.pickup.saveFailed'))
    }
  }

  const save = async (pickupPromisedAt: string | null) => {
    try {
      await updateOrder.mutateAsync({ id: orderId, pickupPromisedAt, expectedPickupPromisedAt: known.current })
      setOpen(false)
    } catch (error: unknown) {
      await reportFailure(error)
    }
  }

  return { open, changeOpen, value, setValue, theirs, save, isPending: updateOrder.isPending }
}
