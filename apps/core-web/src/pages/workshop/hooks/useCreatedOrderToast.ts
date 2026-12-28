import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { useIntakeUndoToast } from './useIntakeUndo'

type CreatedOrderToast = {
  orderId: string
  orderNumber?: string
  message: string
  /** The check-in waits, so the toast links to the order. */
  later: boolean
}

/** The toast of the intake dialog, with "Rückgängig" after accepting an appointment (AUT-3915). */
export function useCreatedOrderToast(stayOnPage: boolean) {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const undoButton = useIntakeUndoToast()
  const accepted = useRef(false)

  return {
    remember: (order: object) => {
      accepted.current = 'intakeUndoOffered' in order && order.intakeUndoOffered === true
    },
    show: ({ orderId, orderNumber, message, later }: CreatedOrderToast) => {
      const numbered = later && orderNumber ? t('orderIntake.successCheckInLater', { orderNumber }) : undefined
      const text = numbered ?? (later ? t('orderIntake.successCheckInLaterNoNumber') : message)
      const path = APP_ROUTE_PATHS.workshopOrderDetail.replace(':id', orderId)
      const open = numbered ? { label: t('orderIntake.openOrder'), onClick: () => navigate(path) } : undefined
      if (accepted.current) toast.success(text, { action: undoButton(orderId, stayOnPage), cancel: open, duration: 10_000 })
      else if (open) toast.success(text, { action: open })
      else toast.success(text)
    },
  }
}
