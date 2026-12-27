import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { useAbortWorkshopOrder, type AbortWorkshopOrderInput } from '@/api/workshop'
import { useOnOrderWish } from '@/features/part-cancellations/use-on-order-wish'
import { amountToText, readAmount } from '@/lib/amount-input'
import { getErrorMessage } from '@/lib/error-utils'
import { useOrderReturnParts } from './useOrderReturnParts'

export type AbortCharge = AbortWorkshopOrderInput['charge']

interface AbortForm {
  reason: string
  charge: AbortCharge | null
  /** null until typed: the suggested rate is shown. */
  rate: string | null
}

const EMPTY_FORM: AbortForm = { reason: '', charge: null, rate: null }

/** Why "stop work" cannot be confirmed yet. */
function missingReasonKey(form: AbortForm, hourlyRate: number | null) {
  if (!form.reason.trim()) return 'statusMenu.abort.needReason' as const
  if (!form.charge) return 'statusMenu.abort.needCharge' as const
  if (form.charge === 'TIME' && !hourlyRate) return 'statusMenu.abort.needRate' as const
  return null
}

/** State of the "stop work" dialog of the order page (AUT-3202). */
export function useWorkshopOrderAbort(orderId: string, hasStagedParts = false) {
  const { t } = useTranslation('workshop')
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState<AbortForm>(EMPTY_FORM)
  const { mutateAsync, isPending } = useAbortWorkshopOrder()
  // A double click arrives before the button re-renders as disabled.
  const submitting = useRef(false)

  const parts = useOrderReturnParts(orderId, open, hasStagedParts)
  const onOrder = useOnOrderWish({ workshopOrderId: orderId }, open)
  const suggested = parts.previewQuery.data?.suggestedHourlyRate
  const rateText = form.rate ?? (suggested ? amountToText(suggested) : '')
  const hourlyRate = readAmount(rateText) || null

  const request = () => {
    parts.resetReturnLocations()
    setForm(EMPTY_FORM)
    setOpen(true)
  }

  const confirm = async () => {
    if (submitting.current || !form.charge) return
    submitting.current = true
    const time = form.charge === 'TIME'
      ? { hourlyRate: hourlyRate ?? undefined, timeLineLabel: t('statusMenu.abort.timeLineLabel') }
      : {}
    try {
      // Before stopping: afterwards the parts no longer belong to the job.
      await onOrder.send(onOrder.parts)
      await mutateAsync({
        id: orderId,
        reason: form.reason.trim(),
        charge: form.charge,
        returnLocations: parts.returnLocations,
        ...time,
      })
      toast.success(t('statusMenu.abort.done'))
      setOpen(false)
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('statusMenu.abort.failed')))
      void parts.previewQuery.refetch()
    } finally {
      submitting.current = false
    }
  }

  return {
    open,
    request,
    close: () => setOpen(false),
    confirm,
    isSaving: isPending,
    reason: form.reason,
    charge: form.charge,
    rateText,
    trackedMinutes: parts.previewQuery.data?.trackedMinutes,
    missingReasonKey: missingReasonKey(form, hourlyRate),
    setReason: (reason: string) => setForm((prev) => ({ ...prev, reason })),
    setCharge: (charge: AbortCharge) => setForm((prev) => ({ ...prev, charge })),
    setRate: (rate: string) => setForm((prev) => ({ ...prev, rate })),
    returnParts: {
      hasStagedParts,
      isLoadingPreview: parts.isLoadingPreview,
      previewError: parts.previewError,
      stagedParts: parts.stagedParts,
      bins: parts.bins,
      selectedLocations: parts.selectedLocations,
      onReturnLocationChange: parts.setReturnLocation,
    },
    onOrder: { parts: onOrder.parts, wish: onOrder.wish, onWishChange: onOrder.setWish },
  }
}
