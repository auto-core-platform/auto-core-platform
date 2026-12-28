import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'
import type { components } from '@/api/generated/openapi'

export type PhoneContact = components['schemas']['GewaehrleistungDueListItemDto']['phone_contact']

/**
 * Why a number is not clickable: grey "no consent" when nobody was ever asked, red "do not call" after an objection,
 * withdrawal or restriction (AUT-3688). Both due lists use the same words.
 */
export function PhoneContactBadge({
  state,
  noConsentTestId = 'customer-no-consent-badge',
  tooltip = true,
}: {
  state: Exclude<PhoneContact, 'GRANTED'>
  noConsentTestId?: string
  /** False on the phone card: no hover there, so the badge is no button and the hint is always a line. */
  tooltip?: boolean
}) {
  const { t } = useTranslation('vehicles')
  const blocked = state === 'BLOCKED'
  const badge = (
    <Badge variant={blocked ? 'destructive' : 'outline'} data-testid={blocked ? 'customer-no-call-badge' : noConsentTestId}>
      {blocked ? t('customerContact.noCall') : t('pickerlDue.noConsentBadge')}
    </Badge>
  )
  return (
    <div className="space-y-1">
      {tooltip ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <button type="button" className="rounded-md max-sm:min-h-11" onClick={(event) => event.stopPropagation()}>
              {badge}
            </button>
          </TooltipTrigger>
          <TooltipContent className="max-w-xs space-y-1">
            {blocked ? (
              <p>{t('customerContact.blockedHint')}</p>
            ) : (
              <>
                <p>{t('pickerlDue.noPhoneConsentHint')}</p>
                <p>{t('pickerlDue.obtainConsentHint')}</p>
              </>
            )}
          </TooltipContent>
        </Tooltip>
      ) : (
        badge
      )}
      {/* Touch screens have no hover: phones show the hint as a line. */}
      {blocked ? null : (
        <p className={cn('whitespace-normal text-xs text-muted-foreground', tooltip && 'sm:hidden')}>
          {t('pickerlDue.obtainConsentHint')}
        </p>
      )}
    </div>
  )
}
