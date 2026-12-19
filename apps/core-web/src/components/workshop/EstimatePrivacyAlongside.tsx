import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useAuthSession } from '@/api/auth-session'
import {
  usePrivacyCommand,
  usePrivacyDeclarations,
  type PrivacyControllerState,
} from '@/api/customer-privacy-declarations'
import { useMySites } from '@/api/sites'
import { Checkbox } from '@/components/ui/checkbox'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { openPrivacyRequest } from '@/features/actions/customer-privacy-actions'
import { extractAccessibleLegalEntities } from '@/pages/customers/customer-consent-controller'
import { describePrivacyError, privacyCardStatus } from '@/pages/customers/privacy/privacy-declaration-view'

/** The customer holds no current declaration and none is already on its way: the tablet send can carry one along. */
function needsPrivacyDeclaration(state: PrivacyControllerState | undefined): state is PrivacyControllerState {
  if (!state?.currentVersion || openPrivacyRequest(state)) return false
  const kind = privacyCardStatus(state).kind
  return kind === 'never' || kind === 'newVersionOpen'
}

/**
 * "DSGVO am Tablet mitsenden" (AUT-2736): a second, own request that goes to the same tablet right after the KVA
 * folder (autosign cannot combine a form with other documents). The order is only context. Nothing is pre-selected.
 */
export function useEstimatePrivacyAlongside(customerId: string | undefined, workshopOrderId: string | undefined, enabled: boolean) {
  const { t } = useTranslation('workshop')
  const { t: tCustomers } = useTranslation('customers')
  const access = useAccess()
  const session = useAuthSession()
  const sites = useMySites()
  const allowed = enabled && can(access, 'customer.privacy.signature.request') && can(access, 'customer.consent.read')
  const declarations = usePrivacyDeclarations(customerId ?? '', allowed)
  const command = usePrivacyCommand(customerId ?? '')
  const [checked, setChecked] = useState(false)
  const { activeSiteLegalEntityId } = extractAccessibleLegalEntities(sites.data, session.data?.activeSiteId)
  const controllers = declarations.data ?? []
  const state = controllers.find((entry) => entry.controllerLegalEntityId === activeSiteLegalEntityId) ?? controllers[0]
  const offered = needsPrivacyDeclaration(state) ? state : null

  /** Called after the KVA request was created; a failure here never undoes the KVA send, it is only reported. */
  const sendAlong = async (clientId: string) => {
    if (!offered || !checked || !customerId) return
    try {
      await command.mutateAsync({
        type: 'create',
        customerId,
        body: { controllerLegalEntityId: offered.controllerLegalEntityId, channel: 'TABLET', clientId, workshopOrderId },
      })
      toast.success(t('estimateSend.privacy.sent'))
    } catch (error) {
      toast.error(`${t('estimateSend.privacy.failed')} ${describePrivacyError(error, tCustomers)}`)
    }
  }
  /** Wraps the dialog's send: after a tablet send of the KVA folder the declaration follows. */
  const after =
    <Args extends [unknown, string, { channel?: string; clientId?: string }?]>(send: (...args: Args) => Promise<void>) =>
    async (...args: Args) => {
      await send(...args)
      const [, channel, signature] = args
      if (channel === 'AUTOSIGN' && signature?.channel === 'TABLET' && signature.clientId) await sendAlong(signature.clientId)
    }
  return { offered, checked, setChecked, sendAlong, after }
}

type Alongside = ReturnType<typeof useEstimatePrivacyAlongside>

/** The hint with its opt-in box; only shown while the customer has no current declaration. */
export function EstimatePrivacyAlongsideHint({ alongside, disabled }: { alongside: Alongside; disabled: boolean }) {
  const { t } = useTranslation('workshop')
  if (!alongside.offered) return null
  return (
    <div className='space-y-2 rounded border p-3' data-testid='send-privacy-hint'>
      <div className='flex items-center gap-2'>
        <p className='text-sm font-medium'>{t('estimateSend.privacy.notice')}</p>
        <InfoHint label={t('estimateSend.privacy.hintLabel')}>{t('estimateSend.privacy.infoText')}</InfoHint>
      </div>
      <div className='flex items-start gap-2'>
        <Checkbox
          id='estimate-send-privacy-alongside'
          checked={alongside.checked}
          disabled={disabled}
          onCheckedChange={(next) => alongside.setChecked(next === true)}
        />
        <Label htmlFor='estimate-send-privacy-alongside' className='font-normal leading-snug'>
          {t('estimateSend.privacy.label')}
        </Label>
      </div>
    </div>
  )
}
