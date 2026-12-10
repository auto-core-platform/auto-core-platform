import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'

import type { BookingRequestItem } from '@/api/online-booking'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { filterBookingRequests } from '@/lib/booking-request-match'

/** The page search lives in the URL (`?q=`), so a Cmd+K hit or a link opens the list already filtered. */
export function useBookingRequestSearch(items: BookingRequestItem[]) {
  const [searchParams, setSearchParams] = useSearchParams()
  const query = searchParams.get('q') ?? ''
  const visibleItems = useMemo(() => filterBookingRequests(items, query), [items, query])
  const setQuery = (value: string) =>
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (value) next.set('q', value)
        else next.delete('q')
        return next
      },
      { replace: true },
    )
  return { query, setQuery, visibleItems, searching: query.trim() !== '' }
}

export function BookingRequestSearchField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation('workshop')
  return (
    <div className="space-y-1">
      <Label htmlFor="booking-request-search" className="sr-only">
        {t('bookingRequests.searchLabel')}
      </Label>
      <Input
        id="booking-request-search"
        type="search"
        className="max-md:min-h-11 md:max-w-sm"
        value={value}
        maxLength={100}
        placeholder={t('bookingRequests.searchPlaceholder')}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  )
}
