import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ChevronLeft, ChevronRight, Printer } from 'lucide-react'

import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { formatIsoDateOnly } from '@/lib/format'
import { cn } from '@/lib/utils'

import type { TyrePrepareItem } from '@/api/tyre-prepare'
import { countOpen, stepPrepareDate, type PrepareSort } from './tyre-prepare-model'

const ICON_LINK = cn(buttonVariants({ variant: 'outline', size: 'icon' }), 'min-h-11 min-w-11')

type HeaderProps = {
  targetDate: string | undefined
  leadWorkingDays: number
  items: readonly TyrePrepareItem[]
  sort: PrepareSort
  onSortChange: (sort: PrepareSort) => void
  onDateChange: (date: string) => void
}

function DayStep({ targetDate, direction }: { targetDate: string; direction: -1 | 1 }) {
  const { t } = useTranslation('inventory')
  const Icon = direction < 0 ? ChevronLeft : ChevronRight
  return (
    <Link
      to={{ search: `?date=${stepPrepareDate(targetDate, direction)}` }}
      className={ICON_LINK}
      aria-label={t(direction < 0 ? 'tyreStorage.prepare.prevDay' : 'tyreStorage.prepare.nextDay')}
    >
      <Icon className="size-4" aria-hidden />
    </Link>
  )
}

/** Target date and lead time (both from the server), the date picker with ‹ ›, sort toggle and print link. */
export function TyrePrepareHeader({ targetDate, leadWorkingDays, items, sort, onSortChange, onDateChange }: HeaderProps) {
  const { t } = useTranslation('inventory')
  const printHref = `${APP_ROUTE_PATHS.tyreStoragePreparePrint}${targetDate ? `?date=${targetDate}` : ''}`

  return (
    <header className="space-y-3">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h1 className="text-2xl font-semibold">{t('tyreStorage.prepare.title')}</h1>
        {targetDate ? (
          <p className="text-lg font-medium">
            {formatIsoDateOnly(targetDate)}
            <span className="ml-3 text-sm font-normal text-muted-foreground">
              {t('tyreStorage.prepare.lead', { count: leadWorkingDays })}
            </span>
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {targetDate ? <DayStep targetDate={targetDate} direction={-1} /> : null}
        <Input
          type="date"
          aria-label={t('tyreStorage.prepare.datePicker')}
          className="h-11 w-auto"
          value={targetDate ?? ''}
          onChange={(event) => event.target.value && onDateChange(event.target.value)}
        />
        {targetDate ? <DayStep targetDate={targetDate} direction={1} /> : null}
        <ToggleGroup
          type="single"
          variant="outline"
          value={sort}
          onValueChange={(value) => value && onSortChange(value as PrepareSort)}
          aria-label={t('tyreStorage.prepare.sort')}
        >
          <ToggleGroupItem value="bin" className="h-11">
            {t('tyreStorage.prepare.sortBin')}
          </ToggleGroupItem>
          <ToggleGroupItem value="time" className="h-11">
            {t('tyreStorage.prepare.sortTime')}
          </ToggleGroupItem>
        </ToggleGroup>
        <Link to={printHref} target="_blank" className={cn(buttonVariants({ variant: 'outline' }), 'min-h-11 gap-2')}>
          <Printer className="size-4" aria-hidden />
          {t('tyreStorage.prepare.print')}
        </Link>
      </div>
      {items.length > 0 ? (
        <p className="text-sm text-muted-foreground">
          {t('tyreStorage.prepare.openCount', { open: countOpen(items), total: items.length })}
        </p>
      ) : null}
    </header>
  )
}
