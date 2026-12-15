import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useRequestPart } from '@/api/mechanic'
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'
import { EMPTY_PART_REQUEST_FORM } from '../constants'
import { descriptionErrorFromApi, validatePartRequest, type PartRequestFieldErrors } from '../part-request'
import type { PartRequestForm } from '../types'

export function useRequestPartForm(taskId: string) {
  const { t } = useTranslation('workshop')
  const requestPart = useRequestPart()
  const [requestPartOpen, setRequestPartOpen] = useState(false)
  const [partForm, setPartForm] = useState<PartRequestForm>(EMPTY_PART_REQUEST_FORM)
  const [partFormErrors, setPartFormErrors] = useState<PartRequestFieldErrors>({})

  const openRequestPart = () => {
    setPartForm(EMPTY_PART_REQUEST_FORM)
    setPartFormErrors({})
    setRequestPartOpen(true)
  }

  const updatePartForm = (updates: Partial<PartRequestForm>) => {
    setPartForm((previous) => ({ ...previous, ...updates }))
    setPartFormErrors((previous) => {
      const next = { ...previous }
      if ('description' in updates) delete next.description
      if ('qty' in updates) delete next.qty
      return next
    })
  }

  const handleRequestPartSubmit = async () => {
    const errors = validatePartRequest(partForm)
    setPartFormErrors(errors)
    if (Object.keys(errors).length > 0) {
      return
    }
    try {
      await requestPart.mutateAsync({
        taskId,
        payload: {
          ...(partForm.itemNo.trim() ? { itemNo: partForm.itemNo.trim() } : {}),
          description: partForm.description.trim(),
          qty: parseFloat(partForm.qty),
        },
      })
      toast.success(t('mechanic.taskDetail.partRequest.toast.submitted'))
      setPartForm(EMPTY_PART_REQUEST_FORM)
      setRequestPartOpen(false)
    } catch (error: unknown) {
      if (getErrorCode(error) === 'PART_REQUEST_QTY_TOO_LARGE') {
        setPartFormErrors({ qty: 'quantityMax' })
        return
      }
      const descriptionError = descriptionErrorFromApi(error)
      if (descriptionError) {
        setPartFormErrors({ description: descriptionError })
        return
      }
      toast.error(
        getErrorMessage(error, t('mechanic.taskDetail.partRequest.toast.failed')),
      )
    }
  }

  return {
    requestPart,
    requestPartOpen,
    setRequestPartOpen,
    partForm,
    updatePartForm,
    partFormErrors,
    openRequestPart,
    handleRequestPartSubmit,
  }
}
