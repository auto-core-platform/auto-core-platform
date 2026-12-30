import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { PaymentDeliveryPhase } from '@/api/payment-delivery'
import { useSideButton } from '@/components/document/use-side-button'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

type Props = {
  phase: PaymentDeliveryPhase | undefined
  /** Withdraws the waiting payment; false when there is none. */
  onCancel: () => boolean
}

/** What happens to the payment while the network is bad (AUT-3340). */
export function PaymentDeliveryNotice({ phase, onCancel }: Props) {
  if (!phase) return null
  return <DeliveryMessage phase={phase} onCancel={onCancel} />
}

function DeliveryMessage({ phase, onCancel }: Props & { phase: 'offline' | 'checking' }) {
  const { t } = useTranslation('finance')
  const { isSide, button } = useSideButton()
  const mountedRef = useRef(false)
  const cancelRef = useRef(() => {})

  useEffect(() => {
    cancelRef.current = () => {
      if (onCancel()) toast.message(t('settlement.delivery.cancelled'))
    }
  })

  // A payment waits only while its notice is on screen: closing the dialog or leaving the page withdraws it,
  // so it can never go out unseen next to a second one.
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      // Deferred: StrictMode unmounts and remounts at once.
      queueMicrotask(() => {
        if (!mountedRef.current) cancelRef.current()
      })
    }
  }, [])

  return (
    <div
      role="status"
      className={cn('flex flex-col gap-1 text-sm', isSide ? 'items-start' : 'max-w-sm items-end text-right max-sm:max-w-none max-sm:items-stretch max-sm:text-left')}
    >
      <p>{t(`settlement.delivery.${phase}`)}</p>
      {phase === 'offline' ? (
        <Button
          type="button"
          variant="outline"
          {...button}
          data-action-exempt="ui-state"
          onClick={() => cancelRef.current()}
        >
          {t('actions.cancel')}
        </Button>
      ) : null}
    </div>
  )
}
