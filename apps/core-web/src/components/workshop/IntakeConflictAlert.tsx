import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import type { ExistingOrderConflict } from '@/features/workshop/intake-form'

type Props = {
  /** Null renders nothing. */
  conflict: ExistingOrderConflict | null
  onOpenOrder: (orderId: string) => void
  pending: boolean
  /** The advisor read the warning and wants a second order next to the open one (AUT-4395). */
  onConfirm: (confirmIds: string[]) => void
}

/** The open-order warning with its link and the confirmation of a second order; scrolls into view and focuses the link, as the dialog body is long on a phone. */
export function IntakeConflictAlert({ conflict, onOpenOrder, pending, onConfirm }: Props) {
  const { t } = useTranslation('workshop')
  const containerRef = useRef<HTMLDivElement>(null)
  const linkRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    containerRef.current?.scrollIntoView?.({ block: 'nearest' })
    linkRef.current?.focus({ preventScroll: true })
  }, [conflict])
  if (!conflict) return null
  const { confirmIds } = conflict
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
          {confirmIds && (
            <Button type="button" size="sm" variant="outline" className="max-sm:min-h-11" disabled={pending} onClick={() => onConfirm(confirmIds)}>
              {t('orderIntake.createSecondOrder')}
            </Button>
          )}
        </AlertDescription>
      </Alert>
    </div>
  )
}
