import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { usePrivacyDeclarations, usePrivacySignatureOptionsByController } from '@/api/customer-privacy-declarations'

/** The privacy declarations of every controller, their autosign options and the state of the selected controller. */
export function useConsentPrivacyData(customerId: string, controllerLegalEntityId: string | undefined, sitesResolved: boolean) {
  const access = useAccess()
  const declarations = usePrivacyDeclarations(customerId, sitesResolved && can(access, 'customer.consent.read'))
  const controllers = declarations.data ?? []
  const optionsByController = usePrivacySignatureOptionsByController(
    customerId,
    controllers.map((entry) => entry.controllerLegalEntityId),
    can(access, 'customer.privacy.signature.request'),
  )
  const selected = controllers.find((entry) => entry.controllerLegalEntityId === controllerLegalEntityId)
  return { controllers, optionsByController, selected }
}
