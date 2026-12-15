import { useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { SlotsState } from './use-booking-slots'
import { groupSlotsByDay } from './slot-helpers'
import type { SlotDay, SlotPeriod, SlotWindow } from './slot-helpers'

type BookingSlotPickerProps = {
  state: SlotsState
  window: SlotWindow
  timezone: string
  selected: string | null
  onSelect: (startAt: string) => void
  onPage: (delta: -1 | 1) => void
}

const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background'
const PERIODS: SlotPeriod[] = ['morning', 'afternoon']

const NEXT_KEYS: Record<string, (index: number, count: number) => number> = {
  ArrowRight: (index, count) => (index + 1) % count,
  ArrowDown: (index, count) => (index + 1) % count,
  ArrowLeft: (index, count) => (index - 1 + count) % count,
  ArrowUp: (index, count) => (index - 1 + count) % count,
  Home: () => 0,
  End: (_index, count) => count - 1,
}

/** Step 1: a horizontally scrollable strip of day chips, a radio group with roving focus. */
function DayStrip({
  days,
  activeKey,
  selectedDayKey,
  onPick,
}: {
  days: SlotDay[]
  activeKey: string
  selectedDayKey: string | undefined
  onPick: (key: string) => void
}) {
  const { t } = useTranslation('workshop')
  const chipRefs = useRef<Array<HTMLButtonElement | null>>([])

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next = NEXT_KEYS[event.key]
    if (!next) return
    event.preventDefault()
    const target = next(index, days.length)
    onPick(days[target].key)
    chipRefs.current[target]?.focus()
  }

  return (
    <div
      role='radiogroup'
      aria-label={t('publicBooking.dayGroup')}
      className='flex snap-x gap-2 overflow-x-auto p-1'
      data-testid='booking-days'
    >
      {days.map((day, index) => {
        const active = day.key === activeKey
        return (
          <button
            key={day.key}
            ref={(element) => {
              chipRefs.current[index] = element
            }}
            type='button'
            role='radio'
            aria-checked={active}
            aria-label={t('publicBooking.dayChipAria', { day: day.label, count: day.slots.length })}
            tabIndex={active ? 0 : -1}
            onClick={() => onPick(day.key)}
            onKeyDown={(event) => onKeyDown(event, index)}
            className={cn(
              'flex min-h-11 min-w-[4.75rem] shrink-0 snap-start flex-col items-center justify-center rounded-lg border px-3 py-1.5 leading-tight transition-colors',
              FOCUS_RING,
              active
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-input bg-card text-foreground hover:bg-accent hover:text-accent-foreground',
              !active && day.key === selectedDayKey && 'border-primary',
            )}
          >
            <span className='text-xs font-medium'>{day.weekday}</span>
            <span className='text-sm font-semibold'>{day.date}</span>
            <span className={cn('text-xs', active ? 'text-primary-foreground/80' : 'text-muted-foreground')}>
              {t('publicBooking.freeCount', { count: day.slots.length })}
            </span>
          </button>
        )
      })}
    </div>
  )
}

/** Step 2: the free start times of the chosen day, split into morning and afternoon. */
function TimeGrid({
  day,
  selected,
  onSelect,
}: {
  day: SlotDay
  selected: string | null
  onSelect: (startAt: string) => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <div role='group' aria-label={t('publicBooking.slotsAria', { day: day.label })} className='space-y-3'>
      {PERIODS.map((period) => {
        const slots = day.slots.filter((slot) => slot.period === period)
        if (slots.length === 0) return null
        return (
          <div key={period} className='space-y-1.5'>
            <h3 className='text-xs font-semibold uppercase tracking-wide text-muted-foreground'>
              {period === 'morning' ? t('publicBooking.morning') : t('publicBooking.afternoon')}
            </h3>
            <div className='grid grid-cols-3 gap-2 min-[400px]:grid-cols-4 sm:grid-cols-6'>
              {slots.map((slot) => {
                const pressed = selected === slot.startAt
                return (
                  <button
                    key={slot.startAt}
                    type='button'
                    aria-pressed={pressed}
                    onClick={() => onSelect(slot.startAt)}
                    className={cn(
                      'min-h-11 w-full rounded-md border px-2 text-sm font-medium tabular-nums transition-colors',
                      FOCUS_RING,
                      pressed
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-input bg-card text-foreground hover:bg-accent hover:text-accent-foreground',
                    )}
                  >
                    {slot.label}
                  </button>
                )
              })}
            </div>
          </div>
        )
      })}
    </div>
  )
}

/**
 * Free start times in two steps: pick a day from the strip, then a time of that day; with earlier/later paging.
 * Only start times: no capacity or customer data.
 */
export function BookingSlotPicker({ state, window, timezone, selected, onSelect, onPage }: BookingSlotPickerProps) {
  const { t } = useTranslation('workshop')
  const [pickedDay, setPickedDay] = useState<string | null>(null)
  const slots = state.status === 'ready' ? state.slots : null
  const days = useMemo(() => (slots ? groupSlotsByDay(slots, timezone) : []), [slots, timezone])

  if (state.status === 'idle') {
    return <p className='text-sm text-muted-foreground'>{t('publicBooking.pickTypeFirst')}</p>
  }
  if (state.status === 'loading') {
    return (
      <p className='flex items-center gap-2 text-sm text-muted-foreground' role='status'>
        <Loader2 className='h-4 w-4 animate-spin' />
        {t('publicBooking.slotsLoading')}
      </p>
    )
  }
  if (state.status !== 'ready') {
    return (
      <p role='alert' className='text-sm text-destructive'>
        {t('publicBooking.slotsFailed')}
      </p>
    )
  }

  // The day of the chosen slot wins over the first day, so coming back to the form shows the chosen time.
  const selectedDayKey = selected ? days.find((day) => day.slots.some((slot) => slot.startAt === selected))?.key : undefined
  const activeDay =
    days.find((day) => day.key === pickedDay) ?? days.find((day) => day.key === selectedDayKey) ?? days[0]

  return (
    <div className='space-y-3' data-testid='booking-slots'>
      {activeDay ? (
        <>
          <DayStrip days={days} activeKey={activeDay.key} selectedDayKey={selectedDayKey} onPick={setPickedDay} />
          <TimeGrid day={activeDay} selected={selected} onSelect={onSelect} />
        </>
      ) : (
        <p className='text-sm text-muted-foreground'>{t('publicBooking.noSlots')}</p>
      )}
      <div className='flex gap-2'>
        <button
          type='button'
          className={buttonVariants({ variant: 'outline' })}
          disabled={!window.hasPrevious}
          onClick={() => onPage(-1)}
        >
          {t('publicBooking.earlier')}
        </button>
        <button
          type='button'
          className={buttonVariants({ variant: 'outline' })}
          disabled={!window.hasNext}
          onClick={() => onPage(1)}
        >
          {t('publicBooking.later')}
        </button>
      </div>
    </div>
  )
}
