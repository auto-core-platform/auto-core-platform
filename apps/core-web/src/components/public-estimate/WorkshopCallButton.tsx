import { Phone } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { contactHref, hasPhoneDigits } from '@/components/contact/contact-href'

/** "+43 (0)1 …" names the trunk zero for domestic calls; after a country code it must not be dialled. */
function dialable(phone: string): string {
  return phone.trim().startsWith('+') ? phone.replace('(0)', '') : phone
}

/** "Werkstatt anrufen" with the number; renders nothing when there is no dialable number. */
export function WorkshopCallButton({ phone }: { phone: string | null | undefined }) {
  const { t } = useTranslation('workshop')
  if (!phone || !hasPhoneDigits(phone)) return null
  return (
    <Button asChild variant='outline' className='h-auto min-h-11 w-full whitespace-normal'>
      <a href={contactHref('phone', dialable(phone))}>
        <Phone className='mr-2 h-4 w-4 shrink-0' aria-hidden />
        {t('publicEstimateApproval.callWorkshop', { phone: phone.trim() })}
      </a>
    </Button>
  )
}
