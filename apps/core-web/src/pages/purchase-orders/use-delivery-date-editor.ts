import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useUpdatePODeliveryDate } from '@/api/purchase-orders'
import type { PurchaseOrder } from '@/api/types'
import { getErrorMessage } from '@/lib/error-utils'
import {
  deliveryDayOf,
  deliveryDayQuestion,
  isPlausibleDeliveryDay,
  type DeliveryDayQuestion,
} from './purchase-order-delivery'

/**
 * State of the delivery day input. A complete date is saved at once; one that looks mistyped first waits as `question`
 * until it is confirmed or discarded (AUT-3305).
 */
export function useDeliveryDateEditor(po: PurchaseOrder) {
  const { t } = useTranslation('finance')
  const update = useUpdatePODeliveryDate()
  const [failedSaves, setFailedSaves] = useState(0)
  const day = deliveryDayOf(po)

  // The field reports only complete dates (typed or picked) or an empty value; a cleared field is saved on blur.
  // The blur asks the input's text, not `value`: a short date is completed in that same blur, and unreadable text stays.
  const [value, setValue] = useState(day)
  const [asked, setAsked] = useState<DeliveryDayQuestion | null>(null)
  const [isUnread, setIsUnread] = useState(false)
  useEffect(() => {
    setValue(day)
    setAsked(null)
  }, [day, failedSaves])

  const save = (next: string, confirmed?: boolean) => {
    update.mutate(
      { id: po.id, expectedDeliveryDate: next || null, ...(confirmed ? { confirmDeliveryDate: true } : {}) },
      {
        onSuccess: () => toast.success(t('purchaseOrders.delivery.saved')),
        onError: (error) => {
          setFailedSaves((count) => count + 1) // remounts the input with the stored day
          toast.error(getErrorMessage(error, t('purchaseOrders.delivery.failed')))
        },
      },
    )
  }

  const commit = (next: string) => {
    setAsked(null)
    if (next === day) return
    const question = deliveryDayQuestion(next, po.createdAt)
    if (question) setAsked(question)
    else save(next)
  }

  const change = (next: string) => {
    setValue(next)
    if (next) commit(next)
    else setAsked(null)
  }

  const confirm = () => {
    setAsked(null)
    save(value, true)
  }

  const discard = () => {
    setAsked(null)
    setValue(day)
  }

  return {
    value,
    change,
    commit,
    setIsUnread,
    /** The open question, hidden while the input's text is no date. */
    question: isUnread ? null : asked,
    // The API stores no day before 2000, even a confirmed one: only the reason and "discard" are offered then.
    confirm: isPlausibleDeliveryDay(value) ? confirm : undefined,
    discard,
  }
}
