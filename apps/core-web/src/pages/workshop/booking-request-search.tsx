import { useTranslation } from 'react-i18next'

import { Input } from '@/components/ui/input'

/** Search of the open list; the term shares `?q=` with the done tab (`useHistoryView`), so a Cmd+K hit opens it filtered. */
export function BookingRequestSearchField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation('workshop')
  return (
    <Input
      type="search"
      className="max-md:min-h-11 md:max-w-sm"
      value={value}
      maxLength={100}
      aria-label={t('bookingRequests.openSearchLabel')}
      placeholder={t('bookingRequests.openSearchPlaceholder')}
      onChange={(event) => onChange(event.target.value)}
      data-testid="booking-requests-open-search"
    />
  )
}
