import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useWorkshopCheckIn } from '@/api/workshop-check-in'
import { Button } from '@/components/ui/button'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'

/**
 * The ONE primary action of the work order page: the check-in link while the vehicle check-in is open, afterwards the
 * given checkout action. While the check-in state loads it counts as open, so the action does not flicker; a failed
 * read falls back to the checkout action. Without a check-in link the checkout action is shown and nothing is read.
 */
export function OrderPrimaryAction({
  orderId,
  checkInHref,
  checkoutAction,
}: {
  orderId: string
  checkInHref: string | null | undefined
  checkoutAction: ReactNode
}) {
  if (!checkInHref) return <>{checkoutAction}</>
  return <CheckInGate orderId={orderId} checkInHref={checkInHref} checkoutAction={checkoutAction} />
}

function CheckInGate({ orderId, checkInHref, checkoutAction }: { orderId: string; checkInHref: string; checkoutAction: ReactNode }) {
  const { data, isSuccess, isError } = useWorkshopCheckIn(orderId)
  const checkInDone = isSuccess && data?.status === 'COMPLETED'
  if (isError || checkInDone) return <>{checkoutAction}</>
  return <OrderMainAction checkInHref={checkInHref} />
}

/** The link to the vehicle check-in (Fahrzeugannahme). */
function OrderMainAction({ checkInHref }: { checkInHref: string }) {
  const { t } = useTranslation('workshop')
  return (
    <Button
      variant="default"
      className="min-h-11"
      data-action-id={ENTITY_ACTION_IDS.workOrderCheckIn}
      asChild
    >
      <Link to={checkInHref} data-testid="workshop-order-check-in-link">
        {t('orderHeader.startCheckIn')}
      </Link>
    </Button>
  )
}
