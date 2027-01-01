import { useTranslation } from 'react-i18next'

import { phoneDetails } from '@/components/customers/customer-phone-text'
import { Button } from '@/components/ui/button'
import type { CustomerPhoneNumber } from '@/lib/phone-digits'

/** AUT-4905: fills the callback field with one of several customer numbers, like typing it. Saves nothing. */
export function CallbackPhonePicks({ phones, onPick }: { phones: CustomerPhoneNumber[]; onPick: (phone: string) => void }) {
  const { t } = useTranslation('workshop')
  const { t: tCommon } = useTranslation('common')
  if (phones.length < 2) return null
  return (
    <div role="group" aria-label={t('startService.callbackPhonePick')} className="flex flex-wrap gap-2">
      {phones.map((entry) => {
        const details = phoneDetails(entry, tCommon)
        return (
          <Button
            key={entry.phone}
            type="button"
            variant="outline"
            className="h-auto min-h-11 max-w-full whitespace-normal break-words"
            data-action-exempt="ui-state"
            onClick={() => onPick(entry.phone)}
          >
            <span>{entry.phone}</span>
            {details ? <span className="font-normal text-muted-foreground">{details}</span> : null}
          </Button>
        )
      })}
    </div>
  )
}
