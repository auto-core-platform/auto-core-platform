import { useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Phone } from 'lucide-react'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { boardKeys, workshopKeys } from '@/api/workshop'
import { workshopCommunicationKeys } from '@/api/workshop-communications'
import {
  recordWorkshopCustomerContact,
  sendWorkshopCustomerContactEmail,
  useWorkshopCustomerContact,
  type WorkshopCustomerContact,
} from '@/api/workshop-customer-contact'
import { Button } from '@/components/ui/button'
import { contactHref, hasPhoneDigits } from '@/components/contact/contact-href'
import { CustomerOtherPhones } from '@/components/customers/CustomerOtherPhones'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import {
  createWorkOrderContactStepActions,
  type WorkOrderContactStepContext,
} from '@/features/actions/work-order-contact-actions'
import { getPermissionAwareErrorMessage } from '@/lib/error-utils'

/** Runs one contact step, reports it and refreshes everything that shows the contact. */
function useContactStep(orderId: string, onDone: () => void) {
  const { t } = useTranslation('workshop')
  const queryClient = useQueryClient()
  const [pending, setPending] = useState(false)
  const run = async (step: () => Promise<void>, success: string) => {
    setPending(true)
    try {
      await step()
      toast.success(success)
      void queryClient.invalidateQueries({ queryKey: boardKeys.active() })
      void queryClient.invalidateQueries({ queryKey: workshopKeys.detail(orderId) })
      void queryClient.invalidateQueries({ queryKey: workshopCommunicationKeys.order(orderId) })
      onDone()
    } catch (error: unknown) {
      toast.error(getPermissionAwareErrorMessage(error, t('customerContact.failed')))
    } finally {
      setPending(false)
    }
  }
  return { pending, run }
}

function ContactSteps({ orderId, contact, onDone }: { orderId: string; contact: WorkshopCustomerContact; onDone: () => void }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const { pending, run } = useContactStep(orderId, onDone)
  const actions = useMemo(() => createWorkOrderContactStepActions(t), [t])
  const context: WorkOrderContactStepContext = {
    sendEmail: () => void run(() => sendWorkshopCustomerContactEmail(orderId), t('customerContact.sent')),
    reached: () => void run(() => recordWorkshopCustomerContact(orderId, 'REACHED'), t('customerContact.recorded')),
    notReached: () => void run(() => recordWorkshopCustomerContact(orderId, 'NOT_REACHED'), t('customerContact.recorded')),
  }
  const shared = { definitions: actions, record: { orderId }, runContext: context, access, disabled: pending, className: 'min-h-11' }
  const phone = contact.phone
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-1">
        {phone && hasPhoneDigits(phone) ? (
          <Button asChild variant="outline" className="min-h-11 min-w-0 flex-1">
            <a href={contactHref('phone', phone)}>
              <Phone className="mr-2 h-4 w-4" aria-hidden="true" />
              {t('customerContact.call', { phone })}
            </a>
          </Button>
        ) : (
          <p className="min-w-0 text-sm text-muted-foreground break-words">{phone ?? t('customerContact.noPhone')}</p>
        )}
        <CustomerOtherPhones phones={contact.further_phones} shown={[phone]} callable />
      </div>
      {contact.emailKind ? (
        <div className="space-y-1">
          <RegistryActionByIdButton
            {...shared}
            className="min-h-11 w-full"
            actionId={ENTITY_ACTION_IDS.workOrderContactEmail}
            label={contact.emailKind === 'PICKUP_DELAY' ? t('customerContact.emailDelay') : undefined}
          />
          <p className="text-xs text-muted-foreground break-all">{contact.email}</p>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{t('customerContact.noEmail')}</p>
      )}
      <div className="space-y-1 border-t border-border pt-3">
        <p className="text-sm font-medium">{t('customerContact.afterCall')}</p>
        <div className="flex flex-wrap gap-2">
          <RegistryActionByIdButton {...shared} actionId={ENTITY_ACTION_IDS.workOrderContactReached} />
          <RegistryActionByIdButton {...shared} actionId={ENTITY_ACTION_IDS.workOrderContactNotReached} />
        </div>
      </div>
    </div>
  )
}

/** Call, email and call outcome for one order; the number is fetched only now (AUT-3756). */
export function CustomerContactPanel({ orderId, onDone }: { orderId: string; onDone: () => void }) {
  const { t } = useTranslation('workshop')
  const { data, isError, refetch } = useWorkshopCustomerContact(orderId)
  if (data) return <ContactSteps orderId={orderId} contact={data} onDone={onDone} />
  if (isError) {
    return (
      <div role="alert" className="space-y-2">
        <p className="text-sm text-destructive">{t('customerContact.loadError')}</p>
        <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" onClick={() => void refetch()}>
          {t('customerContact.retry')}
        </Button>
      </div>
    )
  }
  return (
    <p role="status" className="text-sm text-muted-foreground">
      {t('customerContact.loading')}
    </p>
  )
}
