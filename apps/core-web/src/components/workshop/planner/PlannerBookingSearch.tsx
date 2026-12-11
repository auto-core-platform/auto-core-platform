import * as React from 'react'
import { Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Input } from '@/components/ui/input'

interface PlannerBookingSearchProps {
  value: string
  onChange: (value: string) => void
  /** Orders matching the query, earliest first; the first one is scrolled into view. */
  matchIds: string[]
}

/** Planner header search: customer, plate or order number; matching cards get highlighted (AUT-2082). */
export function PlannerBookingSearch({ value, onChange, matchIds }: PlannerBookingSearchProps) {
  const { t } = useTranslation('workshop')
  const firstId = matchIds[0]
  React.useEffect(() => {
    if (!firstId) return
    document.querySelector(`[data-testid="planner-booking-${firstId}"]`)?.scrollIntoView?.({ block: 'center', inline: 'center' })
  }, [firstId])

  return (
    <div className="flex items-center gap-2">
      <div className="relative">
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          type="search"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={t('planner.search.placeholder')}
          aria-label={t('planner.search.label')}
          data-testid="planner-booking-search"
          className="w-48 pl-9 max-md:min-h-11"
        />
      </div>
      {value.trim() && (
        <span role="status" data-testid="planner-booking-search-count" className="text-sm whitespace-nowrap text-muted-foreground">
          {matchIds.length ? t('planner.search.count', { count: matchIds.length }) : t('planner.search.none')}
        </span>
      )}
    </div>
  )
}
