import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import type { ExistingOrderConflict } from '@/features/workshop/intake-form'

type Props = {
  conflict: ExistingOrderConflict
  onOpenOrder: (orderId: string) => void
}

/** The open-order conflict with its link; scrolls into view and focuses the link, as the dialog body is long on a phone. */
export function IntakeConflictAlert({ conflict, onOpenOrder }: Props) {
  const { t } = useTranslation('workshop')
  const containerRef = useRef<HTMLDivElement>(null)
  const linkRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    containerRef.current?.scrollIntoView?.({ block: 'nearest' })
    linkRef.current?.focus({ preventScroll: true })
  }, [conflict])
  return (
    <div ref={containerRef} data-testid="intake-conflict" className="scroll-mt-16">
      <Alert>
        <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
          <span>{conflict.message}</span>
          <Button
            ref={linkRef}
            type="button"
            variant="link"
            className="h-auto min-h-11 p-0"
            onClick={() => onOpenOrder(conflict.orderId)}
          >
            {conflict.orderNumber
              ? t('orderIntake.openOrderNumber', { orderNumber: conflict.orderNumber })
              : t('orderIntake.openExistingOrder')}
          </Button>
        </AlertDescription>
      </Alert>
    </div>
  )
}
