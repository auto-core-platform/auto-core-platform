import { useId, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { buttonVariants } from '@/components/ui/button'
import { addLocalDays, formatLocalDateInZone, formatTimeInZone } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { SlotsState } from './use-booking-slots'
import {
  calendarMonths,
  calendarWeeks,
  formatDayLong,
  formatMonthShort,
  groupSlotsByDay,
  weekdayHeaders,
} from './slot-helpers'
import type { SlotDay, SlotPeriod, SlotRange } from './slot-helpers'

type BookingSlotPickerProps = {
  state: SlotsState
  range: SlotRange
  now: Date
  timezone: string
  selected: string | null
  onSelect: (startAt: string) => void
  onRetry: () => void
}

const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background'
const PERIODS: SlotPeriod[] = ['morning', 'afternoon']

/** The bookable day an arrow key moves to: left/right by one free day, up/down by a week, Home/End to the ends. */
function nextBookableKey(key: string, eventKey: string, bookable: string[]): string | undefined {
  switch (eventKey) {
    case 'ArrowRight':
      return bookable.find((candidate) => candidate > key)
    case 'ArrowLeft':
      return [...bookable].reverse().find((candidate) => candidate < key)
    case 'ArrowDown':
      return bookable.find((candidate) => candidate >= addLocalDays(key, 7))
    case 'ArrowUp':
      return [...bookable].reverse().find((candidate) => candidate <= addLocalDays(key, -7))
    case 'Home':
      return bookable[0]
    case 'End':
      return bookable[bookable.length - 1]
    default:
      return undefined
  }
}

type CalendarDayProps = {
  dayKey: string
  /** Free start times on this day; 0 means not bookable. */
  count: number
  inWindow: boolean
  isActive: boolean
  isToday: boolean
  /** Show the short month above the number (first day of the window or of a month). */
  showMonth: boolean
  register: (key: string, element: HTMLButtonElement | null) => void
  onPick: (key: string) => void
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>, key: string) => void
}

/** Background and text of one calendar day: chosen, free, closed inside the window, or outside it. */
function dayStateClass(count: number, inWindow: boolean, isActive: boolean): string {
  if (isActive) return 'cursor-pointer bg-primary font-semibold text-primary-foreground shadow-sm'
  if (count > 0) {
    return 'cursor-pointer border border-primary/25 bg-card font-semibold text-foreground shadow-2xs hover:border-primary hover:bg-primary/10'
  }
  return inWindow ? 'cursor-default text-muted-foreground/70' : 'cursor-default text-muted-foreground/40'
}

/** The small dot under the number: only free days have one, inverted on the chosen day. */
function dayDotClass(count: number, isActive: boolean): string {
  if (count === 0) return 'bg-transparent'
  return isActive ? 'bg-primary-foreground' : 'bg-primary'
}

/** Today gets a thin ring unless it is the chosen day, which is already filled. */
function todayRingClass(isToday: boolean, isActive: boolean): string | false {
  return isToday && !isActive && 'ring-1 ring-inset ring-foreground/40'
}

/** One cell of the calendar grid; closed days stay visible but disabled. */
function CalendarDay({
  dayKey,
  count,
  inWindow,
  isActive,
  isToday,
  showMonth,
  register,
  onPick,
  onKeyDown,
}: CalendarDayProps) {
  const { t, i18n } = useTranslation('workshop')
  const locale = i18n.language
  const free = count > 0
  const day = formatDayLong(dayKey, locale)
  const label = free
    ? t('publicBooking.calendar.dayFree', { day, count })
    : t('publicBooking.calendar.dayClosed', { day })
  return (
    <div role='gridcell' aria-selected={free ? isActive : undefined}>
      <button
        ref={(element) => register(dayKey, element)}
        type='button'
        disabled={!free}
        tabIndex={free && isActive ? 0 : -1}
        aria-current={isToday ? 'date' : undefined}
        aria-label={label}
        onClick={() => onPick(dayKey)}
        onKeyDown={(event) => onKeyDown(event, dayKey)}
        className={cn(
          'flex h-12 w-full flex-col items-center justify-center rounded-lg text-sm leading-none tabular-nums transition-colors',
          FOCUS_RING,
          dayStateClass(count, inWindow, isActive),
          todayRingClass(isToday, isActive),
        )}
      >
        {inWindow && showMonth && (
          <span aria-hidden='true' className='mb-0.5 text-xs font-medium opacity-80'>
            {formatMonthShort(dayKey, locale)}
          </span>
        )}
        <span aria-hidden='true'>{Number(dayKey.slice(8))}</span>
        <span aria-hidden='true' className={cn('mt-1 h-1 w-1 rounded-full', dayDotClass(count, isActive))} />
      </button>
    </div>
  )
}

type CalendarProps = {
  days: SlotDay[]
  firstKey: string
  lastKey: string
  todayKey: string
  activeKey: string | undefined
  onPick: (key: string) => void
}

/** Step 1: the whole bookable window as a month-style grid, Monday to Sunday, without paging or scrolling. */
function BookingCalendar({ days, firstKey, lastKey, todayKey, activeKey, onPick }: CalendarProps) {
  const { t, i18n } = useTranslation('workshop')
  const captionId = useId()
  const locale = i18n.language
  const buttons = useRef(new Map<string, HTMLButtonElement>())
  const counts = useMemo(() => new Map(days.map((day): [string, number] => [day.key, day.slots.length])), [days])
  const bookable = useMemo(() => days.map((day) => day.key), [days])
  const weeks = calendarWeeks(firstKey, lastKey)
  const months = calendarMonths(firstKey, lastKey, locale)

  const register = (key: string, element: HTMLButtonElement | null) => {
    if (element) buttons.current.set(key, element)
    else buttons.current.delete(key)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, key: string) => {
    const target = nextBookableKey(key, event.key, bookable)
    if (!target) return
    event.preventDefault()
    onPick(target)
    buttons.current.get(target)?.focus()
  }

  return (
    <div className='space-y-3 rounded-xl border border-border/80 bg-muted/25 p-3 sm:p-4'>
      <div className='flex items-baseline justify-between gap-2'>
        <p id={captionId} className='text-sm font-semibold'>
          {months.length === 1
            ? months[0]
            : t('publicBooking.calendar.monthSpan', {
                first: months[0],
                last: months[1],
              })}
        </p>
        <p className='flex items-center gap-1.5 text-xs text-muted-foreground'>
          <span aria-hidden='true' className='h-1.5 w-1.5 rounded-full bg-primary' />
          {t('publicBooking.calendar.legend')}
        </p>
      </div>
      <div role='grid' aria-labelledby={captionId} className='space-y-1' data-testid='booking-calendar'>
        <div role='row' className='grid grid-cols-7 gap-1'>
          {weekdayHeaders(locale).map((weekday) => (
            <div
              key={weekday.long}
              role='columnheader'
              aria-label={weekday.long}
              className='py-1 text-center text-xs font-medium text-muted-foreground'
            >
              {weekday.short}
            </div>
          ))}
        </div>
        {weeks.map((week) => (
          <div key={week[0]} role='row' className='grid grid-cols-7 gap-1'>
            {week.map((key) => (
              <CalendarDay
                key={key}
                dayKey={key}
                count={counts.get(key) ?? 0}
                inWindow={key >= firstKey && key <= lastKey}
                isActive={key === activeKey}
                isToday={key === todayKey}
                showMonth={key.endsWith('-01') || key === firstKey}
                register={register}
                onPick={onPick}
                onKeyDown={onKeyDown}
              />
            ))}
          </div>
        ))}
      </div>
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
  const { t, i18n } = useTranslation('workshop')
  const headingId = useId()
  return (
    <section aria-labelledby={headingId} className='space-y-3'>
      <h3 id={headingId} className='text-sm font-semibold'>
        {t('publicBooking.timesFor', {
          day: formatDayLong(day.key, i18n.language),
        })}
      </h3>
      {PERIODS.map((period) => {
        const slots = day.slots.filter((slot) => slot.period === period)
        if (slots.length === 0) return null
        const label = period === 'morning' ? t('publicBooking.morning') : t('publicBooking.afternoon')
        return (
          <div key={period} role='group' aria-label={label} className='space-y-1.5'>
            <p className='text-xs font-medium uppercase tracking-wide text-muted-foreground'>{label}</p>
            <div className='grid grid-cols-4 gap-2 sm:grid-cols-5'>
              {slots.map((slot) => {
                const pressed = selected === slot.startAt
                return (
                  <button
                    key={slot.startAt}
                    type='button'
                    aria-pressed={pressed}
                    onClick={() => onSelect(slot.startAt)}
                    className={cn(
                      'min-h-11 w-full cursor-pointer rounded-lg border text-sm font-medium tabular-nums transition-colors',
                      FOCUS_RING,
                      pressed
                        ? 'border-primary bg-primary text-primary-foreground shadow-sm'
                        : 'border-input bg-card text-foreground hover:border-primary/60 hover:bg-primary/5',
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
    </section>
  )
}

/** The day shown below the calendar: user's picked day, else the chosen slot's day, else the first free day. */
function resolveActiveDay(days: SlotDay[], pickedDay: string | null, selected: string | null): SlotDay | undefined {
  const picked = pickedDay ? days.find((day) => day.key === pickedDay) : undefined
  if (picked) return picked
  const selectedDay = selected ? days.find((day) => day.slots.some((slot) => slot.startAt === selected)) : undefined
  return selectedDay ?? days[0]
}

/** Non-ready states of the slot picker: idle hint, loading placeholder, or retryable error. */
function SlotPickerStatus({ status, onRetry }: { status: 'idle' | 'loading' | 'error'; onRetry: () => void }) {
  const { t } = useTranslation('workshop')
  if (status === 'idle') {
    return <p className='text-sm text-muted-foreground'>{t('publicBooking.pickTypeFirst')}</p>
  }
  if (status === 'loading') {
    return (
      <p
        className='flex min-h-40 items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-muted/20 text-sm text-muted-foreground'
        role='status'
      >
        <Loader2 className='h-4 w-4 animate-spin' />
        {t('publicBooking.slotsLoading')}
      </p>
    )
  }
  return (
    <div role='alert' className='space-y-2'>
      <p className='text-sm text-destructive'>{t('publicBooking.slotsFailed')}</p>
      <button type='button' className={buttonVariants({ variant: 'outline' })} onClick={onRetry}>
        {t('publicBooking.retry')}
      </button>
    </div>
  )
}

/** AUT-4622: the chosen start is when the work begins; the car may be due earlier. */
function BringHint({ slot, timezone }: { slot: { bringAt?: string } | undefined; timezone: string }) {
  const { t } = useTranslation('workshop')
  if (!slot?.bringAt) return null
  return (
    <p className='text-sm font-medium' role='status'>
      {t('bringTime.public', { time: formatTimeInZone(slot.bringAt, timezone) })}
    </p>
  )
}

/**
 * Day calendar for the whole bookable window, then the free times of the chosen day. Only start times: no capacity
 * or customer data.
 */
export function BookingSlotPicker({
  state,
  range,
  now,
  timezone,
  selected,
  onSelect,
  onRetry,
}: BookingSlotPickerProps) {
  const { t } = useTranslation('workshop')
  const slots = state.status === 'ready' ? state.slots : null
  const [picked, setPicked] = useState<{ day: string; forSlots: typeof slots } | null>(null)
  const pickedDay = picked?.forSlots === slots ? picked.day : null
  const days = useMemo(() => (slots ? groupSlotsByDay(slots, timezone) : []), [slots, timezone])

  if (state.status !== 'ready') {
    return <SlotPickerStatus status={state.status} onRetry={onRetry} />
  }

  const todayKey = formatLocalDateInZone(now, timezone)
  const endKey = formatLocalDateInZone(new Date(Date.parse(range.to) - 1), timezone)
  const lastKey = endKey > todayKey ? endKey : todayKey
  const activeDay = resolveActiveDay(days, pickedDay, selected)

  return (
    <div className='space-y-5' data-testid='booking-slots'>
      <BookingCalendar
        days={days}
        firstKey={todayKey}
        lastKey={lastKey}
        todayKey={todayKey}
        activeKey={activeDay?.key}
        onPick={(day) => setPicked({ day, forSlots: slots })}
      />
      {activeDay ? (
        <TimeGrid day={activeDay} selected={selected} onSelect={onSelect} />
      ) : (
        <p className='text-sm text-muted-foreground'>{t('publicBooking.noSlots')}</p>
      )}
      <BringHint slot={state.slots.find((slot) => slot.startAt === selected)} timezone={timezone} />
    </div>
  )
}
