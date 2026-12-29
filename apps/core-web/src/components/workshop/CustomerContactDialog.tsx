import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { boardKeys, useUpdateWorkshopOrder } from '@/api/workshop'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { canActOnReadyEmail } from '@/features/actions/action-role-predicates'
import { fromLocalDateTimeValue, toLocalDateTimeValue } from '@/features/workshop/intake-commitments'
import { getPermissionAwareErrorMessage } from '@/lib/error-utils'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import { CustomerContactPanel } from './CustomerContactPanel'
import type { CustomerContactRequest } from './customer-contact-context'

/** The promise moves first; only then the customer is offered the message (AUT-3756). */
function NewPickupForm({ request, onSaved }: { request: CustomerContactRequest; onSaved: () => void }) {
  const { t } = useTranslation('workshop')
  const queryClient = useQueryClient()
  const updateOrder = useUpdateWorkshopOrder()
  const current = request.pickupPromisedAt ?? null
  const [value, setValue] = useState(() => toLocalDateTimeValue(current, DEFAULT_TIME_ZONE))
  const [openedAt] = useState(() => Date.now())
  const iso = fromLocalDateTimeValue(value, DEFAULT_TIME_ZONE)
  const reason = iso && Date.parse(iso) > openedAt ? null : t('customerContact.pickupReason')

  const save = async () => {
    if (!iso) return
    try {
      await updateOrder.mutateAsync({ id: request.orderId, pickupPromisedAt: iso, expectedPickupPromisedAt: current })
      toast.success(t('customerContact.pickupSaved'))
      onSaved()
    } catch (error: unknown) {
      toast.error(getPermissionAwareErrorMessage(error, t('customerContact.pickupFailed')))
    } finally {
      void queryClient.invalidateQueries({ queryKey: boardKeys.active() })
    }
  }

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (!reason) void save()
      }}
    >
      <div className="space-y-1">
        <Label htmlFor="delay-pickup-input">{t('customerContact.newPickup')}</Label>
        <Input
          id="delay-pickup-input"
          type="datetime-local"
          className="min-h-11"
          aria-required="true"
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
      </div>
      <Button
        type="submit"
        className="min-h-11 w-full"
        disabled={reason !== null || updateOrder.isPending}
        aria-describedby={disabledReasonDescribedBy('delay-pickup-reason', reason)}
      >
        {t('customerContact.savePickup')}
      </Button>
      <DisabledReason id="delay-pickup-reason" reason={reason} />
    </form>
  )
}

export function CustomerContactDialog({ request, onClose }: { request: CustomerContactRequest; onClose: () => void }) {
  const { t } = useTranslation('workshop')
  const mayContact = canActOnReadyEmail(useAccess())
  const [pickupSaved, setPickupSaved] = useState(false)
  const askPickup = request.mode === 'delay' && !pickupSaved
  const title = request.mode === 'delay' ? 'customerContact.reportDelay' : 'customerContact.action'
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-sm" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>
            {t(title)}
            <span className="block text-sm font-normal text-muted-foreground">{request.orderNumber}</span>
          </DialogTitle>
        </DialogHeader>
        {askPickup ? (
          <NewPickupForm request={request} onSaved={() => (mayContact ? setPickupSaved(true) : onClose())} />
        ) : (
          <CustomerContactPanel orderId={request.orderId} onDone={onClose} />
        )}
      </DialogContent>
    </Dialog>
  )
}
