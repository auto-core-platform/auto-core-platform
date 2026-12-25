import { useCallback } from 'react'
import { getErrorMessage } from '@/lib/error-utils'
import { toast } from 'sonner'
import { useSendPickupEmail, type CounterOrderStatus } from '@/api/counter-parts'
import { createCounterPartPickupEmailAction } from '@/features/actions/counter-part-actions'
import { formatDate } from '@/lib/format'
import { CounterActionButton } from './CounterActionButton'
import { useCounterTexts } from './use-counter-texts'

/** Tell the customer: one e-mail on the clerk's click, else the phone number. */
export function PickupContact({ orderId, status }: { orderId: string; status: CounterOrderStatus }) {
  const { t } = useCounterTexts()
  const sendEmail = useSendPickupEmail()
  const { mutate } = sendEmail
  const send = useCallback(
    () =>
      mutate(orderId, {
        onSuccess: () => toast.success(t('counterParts.emailQueued')),
        onError: (error) => toast.error(getErrorMessage(error, t('counterParts.saveFailed'))),
      }),
    [mutate, orderId, t],
  )

  const call = status.phone ? (
    <a href={`tel:${status.phone}`} className="inline-flex min-h-11 items-center font-medium text-primary hover:underline">
      {t(status.emailFailed ? 'counterParts.callCustomer' : 'counterParts.call', { phone: status.phone })}
    </a>
  ) : (
    <p className="text-sm text-muted-foreground">{t('counterParts.noContact')}</p>
  )

  if (status.emailFailed) {
    return (
      <div>
        <p role="alert" className="text-sm text-destructive">{t('counterParts.emailFailed')}</p>
        {call}
      </div>
    )
  }
  if (status.emailSentAt) {
    return <p className="text-sm text-muted-foreground">{t('counterParts.emailSent', { date: formatDate(status.emailSentAt) })}</p>
  }
  if (!status.canEmail) return call
  return (
    <CounterActionButton
      createAction={createCounterPartPickupEmailAction}
      variant="default"
      enabled={!sendEmail.isPending && !sendEmail.isSuccess}
      onRun={send}
    />
  )
}
