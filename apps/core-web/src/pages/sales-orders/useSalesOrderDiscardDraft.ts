import { useEffect, useRef, type MutableRefObject } from 'react'
import type { UseFormReturn } from 'react-hook-form'
import { toast } from 'sonner'
import { useDeleteSalesOrder } from '@/api/sales-orders'
import { getErrorMessage } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import type { SalesOrderForm } from './sales-order-form'

/**
 * Cancel/back after a draft was created and its lines were removed again: the empty order would
 * stay in the lists with a number, so it is deleted (nothing is lost). Returns false if that failed.
 */
export function useDiscardEmptyDraft(form: UseFormReturn<SalesOrderForm>, orderIdRef: MutableRefObject<string | null>) {
  const deleteMutation = useDeleteSalesOrder()
  const deleteMutationRef = useRef(deleteMutation)
  useEffect(() => {
    deleteMutationRef.current = deleteMutation
  })

  return async () => {
    const id = orderIdRef.current
    if (!id || form.getValues('items').length > 0) return true
    try {
      await deleteMutationRef.current.mutateAsync(id)
      orderIdRef.current = null
      return true
    } catch (error) {
      toast.error(getErrorMessage(error, i18n.t('common:documentSave.error')))
      return false
    }
  }
}
