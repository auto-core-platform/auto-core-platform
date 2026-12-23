import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { can, type Access } from '@/access/access'
import type { PrivacyControllerState } from '@/api/customer-privacy-declarations'
import { Button } from '@/components/ui/button'
import { openPrivacyRequest } from '@/features/actions/customer-privacy-actions'

/**
 * No published template for the customer type (AUT-2830): who can fix it, and where. Members who may request a
 * signature already read the reason under the disabled buttons; everyone else reads it here.
 */
export function PrivacyTemplateNotice({ state, access }: { state: PrivacyControllerState; access: Access }) {
  const { t } = useTranslation('customers')
  if (state.currentVersion) return null
  const reasonShownAtButtons = can(access, 'customer.privacy.signature.request') && !openPrivacyRequest(state)
  return (
    <div className='flex flex-col items-start gap-1 text-sm' data-testid='privacy-template-notice'>
      {reasonShownAtButtons ? null : <p>{t(`privacy.reasons.noTemplate.${state.customerType}`)}</p>}
      {can(access, 'settings.integrations.autosign.manage') ? (
        <Button asChild variant='link' className='min-h-11 px-0'>
          <Link to='/settings/autosign'>{t('privacy.template.setUp')}</Link>
        </Button>
      ) : (
        <p className='text-muted-foreground'>{t('privacy.template.askAdmin')}</p>
      )}
    </div>
  )
}
