import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useAccess } from '@/access/use-access'
import { useDeleteCustomer } from '@/api/customers'
import { canEraseCustomerData } from '@/features/actions/action-role-predicates'
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'

type UseCustomerDeleteHandlerOptions = {
  onDeleted?: () => void
}

export function useCustomerDeleteHandler(options: UseCustomerDeleteHandlerOptions = {}) {
  const { onDeleted } = options
  const { t } = useTranslation('customers')
  const deleteMutation = useDeleteCustomer()
  const access = useAccess()
  const canErase = canEraseCustomerData(access)

  return useCallback(
    async (id: string) => {
      try {
        await deleteMutation.mutateAsync(id)
        toast.success(t('list.deleted'))
        onDeleted?.()
      } catch (error: unknown) {
        // Roles without the erasure cannot use either way the API's text names (AUT-2820).
        const askAdmin = !canErase && getErrorCode(error) === 'CUSTOMER_HAS_ACTIVE_REFERENCES'
        toast.error(askAdmin ? t('list.deleteBlockedAskAdmin') : getErrorMessage(error, t('list.deleteFailed')))
      }
    },
    [canErase, deleteMutation, onDeleted, t],
  )
}
