import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'

import { useCreateWorkshopTask } from '@/api/workshop'
import { useCreateWorkshopEstimateQuote } from '@/api/workshop-estimates'
import { newEstimateOrderPath } from '@/features/workshop/new-estimate-prefill'
import { getErrorMessage } from '@/lib/error-utils'

/**
 * Creates order and estimate in one call, adds one empty task to a fresh quote (so the position search is there to
 * type into) and opens the order with the cursor in that search. An order that was already open is just opened.
 */
export function useSubmitNewEstimate(onDone: () => void) {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const createQuote = useCreateWorkshopEstimateQuote()
  const createTask = useCreateWorkshopTask()
  const [error, setError] = useState('')

  const submit = async (input: { customerId: string; vehicleId: string; requested_by_customer?: boolean }) => {
    setError('')
    try {
      const quote = await createQuote.mutateAsync(input)
      const task = quote.reused
        ? undefined
        : await createTask
            .mutateAsync({ orderId: quote.orderId, title: t('estimateQuote.defaultTaskTitle') })
            .catch(() => undefined)
      toast.success(
        quote.reused
          ? t(quote.estimateCreated ? 'estimateQuote.reused' : 'estimateQuote.opened', {
              number: quote.estimateNumber,
              order: quote.orderNumber,
            })
          : t('estimateQuote.created', { number: quote.estimateNumber }),
      )
      onDone()
      navigate(newEstimateOrderPath(quote.orderId, task?.id, quote.version))
    } catch (cause: unknown) {
      setError(getErrorMessage(cause, t('estimateQuote.failed')))
    }
  }

  return { submit, error, isPending: createQuote.isPending || createTask.isPending }
}
