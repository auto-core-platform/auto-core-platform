import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Printer } from 'lucide-react'

import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { buttonVariants } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { formatIsoDateOnly } from '@/lib/format'
import { cn } from '@/lib/utils'

import type { TyrePrepareItem } from '@/api/tyre-prepare'
import { countOpen, type PrepareSort } from './tyre-prepare-model'

type HeaderProps = {
  targetDate: string | undefined
  leadWorkingDays: number
  items: readonly TyrePrepareItem[]
  sort: PrepareSort
  onSortChange: (sort: PrepareSort) => void
  onDateChange: (date: string) => void
}

/** Target date and lead time (both from the server), the date picker, sort toggle and print link. */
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
        <div className="w-44">
          <DateField
            aria-label={t('tyreStorage.prepare.datePicker')}
            className="h-11"
            value={targetDate ?? ''}
            onChange={(next) => next && onDateChange(next)}
          />
        </div>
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
