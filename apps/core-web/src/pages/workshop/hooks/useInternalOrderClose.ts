import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useCloseInternalOrder } from '@/api/internal-order-close'
import { useAskFirst } from './useAskFirst'

/** AUT-3911: "Ohne Rechnung abschließen" asks first. */
export function useInternalOrderClose(orderId: string) {
  const { t } = useTranslation('workshop')
  const { mutateAsync, isPending } = useCloseInternalOrder()
  const close = useCallback(async () => {
    await mutateAsync(orderId)
    toast.success(t('orderPayers.closed'))
  }, [mutateAsync, orderId, t])

  return { ...useAskFirst(close, t('orderPayers.closeFailed')), isPending }
}
