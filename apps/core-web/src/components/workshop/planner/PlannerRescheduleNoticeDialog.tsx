import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Mail, Phone, BellOff } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { workshopKeys } from '@/api/workshop'
import { workshopCommunicationKeys } from '@/api/workshop-communications'
import { recordWorkshopRescheduleNotice, type RescheduleNoticeDecision } from '@/api/workshop-reschedule-notice'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'
import type { RescheduleNoticeTarget } from './planner-reschedule-notice'

const NOT_PENDING_CODE = 'RESCHEDULE_NOTICE_NOT_PENDING'

const OPTIONS = [
  { decision: 'EMAIL', icon: Mail, labelKey: 'planner.rescheduleNotice.email' },
  { decision: 'PHONE', icon: Phone, labelKey: 'planner.rescheduleNotice.phone' },
  { decision: 'NOT_NEEDED', icon: BellOff, labelKey: 'planner.rescheduleNotice.notNeeded' },
] as const

/** After a customer appointment moved: email the customer, call them, or note that no notice is needed (AUT-2078). */
export function PlannerRescheduleNoticeDialog({
  target,
  onClose,
}: {
  target: RescheduleNoticeTarget | null
  onClose: () => void
}) {
  const { t } = useTranslation('workshop')
  const queryClient = useQueryClient()
  const [error, setError] = useState<string | null>(null)
  const record = useMutation({
    mutationFn: (decision: RescheduleNoticeDecision) => {
      if (!target) throw new Error('No order selected')
      return recordWorkshopRescheduleNotice(target.orderId, decision)
    },
  })

  const refresh = (orderId: string) =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: workshopKeys.planner() }),
      queryClient.invalidateQueries({ queryKey: workshopCommunicationKeys.order(orderId) }),
    ])

  const choose = async (decision: RescheduleNoticeDecision) => {
    if (!target) return
    setError(null)
    try {
      await record.mutateAsync(decision)
      toast.success(t(`planner.rescheduleNotice.saved.${decision}`))
      await refresh(target.orderId)
      onClose()
    } catch (failure: unknown) {
      if (getErrorCode(failure) === NOT_PENDING_CODE) {
        await refresh(target.orderId)
        onClose()
        return
      }
      setError(getErrorMessage(failure, t('planner.rescheduleNotice.error')))
    }
  }

  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) {
          setError(null)
          onClose()
        }
      }}
    >
      <DialogContent data-testid="planner-reschedule-notice-dialog">
        <DialogHeader>
          <DialogTitle>{t('planner.rescheduleNotice.title')}</DialogTitle>
          <DialogDescription>
            {target?.customerName
              ? t('planner.rescheduleNotice.descriptionNamed', {
                  orderNumber: target.orderNumber,
                  customer: target.customerName,
                })
              : t('planner.rescheduleNotice.description', { orderNumber: target?.orderNumber ?? '' })}
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <Alert variant="destructive" data-testid="planner-reschedule-notice-error">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        <div className="flex flex-col gap-2">
          {OPTIONS.map(({ decision, icon: Icon, labelKey }) => (
            <Button
              key={decision}
              variant={decision === 'EMAIL' ? 'default' : 'outline'}
              className="min-h-11 justify-start"
              disabled={record.isPending}
              data-testid={`planner-reschedule-notice-${decision}`}
              onClick={() => void choose(decision)}
            >
              <Icon className="size-4" aria-hidden />
              {t(labelKey)}
            </Button>
          ))}
        </div>
        <DialogFooter>
          <Button variant="ghost" className="min-h-11" disabled={record.isPending} onClick={onClose}>
            {t('planner.rescheduleNotice.later')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
