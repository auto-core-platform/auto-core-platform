import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { useCancelWorkshopOrder } from '@/api/workshop'
import { getErrorMessage } from '@/lib/error-utils'

/** Confirm-then-cancel state of the order page (AUT-2499). A refusal of the server is shown as its message. */
export function useWorkshopOrderCancel(orderId: string) {
  const { t } = useTranslation('workshop')
  const [open, setOpen] = useState(false)
  const { mutateAsync, isPending } = useCancelWorkshopOrder()
  const request = useCallback(() => setOpen(true), [])
  const close = useCallback(() => setOpen(false), [])
  const confirm = useCallback(async () => {
    try {
      await mutateAsync(orderId)
      toast.success(t('statusMenu.toast.cancelled'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('statusMenu.toast.failed')))
    } finally {
      setOpen(false)
    }
  }, [mutateAsync, orderId, t])
  return { open, request, close, confirm, isCancelling: isPending }
}
