import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { recordWorkshopReadyPhoneInformed } from '@/api/workshop-ready-email'
import { getErrorMessage } from '@/lib/error-utils'

/** Records the phone notification of an order's ready notice and reports the result as a toast (AUT-2028). */
export function useReadyPhoneInformed(orderId: string, onRecorded: () => Promise<unknown>) {
  const { t } = useTranslation('workshop')
  const [pending, setPending] = useState(false)
  const record = useCallback(async () => {
    setPending(true)
    try {
      await recordWorkshopReadyPhoneInformed(orderId)
      toast.success(t('readyEmail.phoneSuccess'))
      await onRecorded()
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('readyEmail.phoneError')))
    } finally {
      setPending(false)
    }
  }, [orderId, onRecorded, t])
  return { pending, record }
}
