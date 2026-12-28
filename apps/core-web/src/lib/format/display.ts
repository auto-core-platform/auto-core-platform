import { i18n } from '@/lib/i18n/init-i18n'
import { DEFAULT_TIME_ZONE, FORMAT_LOCALE } from '@/lib/i18n/constants'
import {
  formatToPartsInZone,
  formatWithIntlCurrency,
  formatWithIntlDateTime,
  formatWithIntlDateTimeInLocale,
  formatWithIntlDateTimeInZone,
  formatWithIntlNumber,
  formatWithIntlNumberInLocale,
} from './intl-private'
import { parseFiniteNumber, parseIsoDateOnly, toDate } from './parse'

function missingPlaceholder(): string {
  return i18n.t('common:placeholders.missing')
}

export function formatInvoiceNumber(
  invoice: { invoice_number?: string | null; draft_number?: string } | null | undefined,
): string {
  return invoice?.invoice_number || invoice?.draft_number || missingPlaceholder()
}

export function formatNumber(
  value: number | string | null | undefined,
  options?: Intl.NumberFormatOptions,
): string {
  const parsed = parseFiniteNumber(value)
  if (parsed == null) {
    return missingPlaceholder()
  }
  return formatWithIntlNumber(parsed, options)
}

/** API decimal strings ("1.000", "0.250") as de-AT quantity: "1", "0,25". */
export function formatQuantity(value: number | string | null | undefined): string {
  return formatNumber(value, { maximumFractionDigits: 3 })
}

/** Quantity in the UI language, no needless decimals by default: DE "4,5", EN "4.5", whole numbers "2". */
export function formatQuantityLocalized(
  value: number | string | null | undefined,
  language: string = 'de',
  options: Intl.NumberFormatOptions = { maximumFractionDigits: 3 },
): string {
  const parsed = parseFiniteNumber(value)
  if (parsed == null || !language.startsWith('en')) return formatNumber(value, options)
  return formatWithIntlNumberInLocale(parsed, 'en-GB', options)
}

/** Editable quantity input value: de-AT decimal comma, no thousand grouping ("1.000" -> "1", never "1.000" for 1000). */
export function formatQuantityInput(value: number | string | null | undefined): string {
  return formatNumber(value, { maximumFractionDigits: 3, useGrouping: false })
}

export function formatCurrency(
  amount: number | string | null | undefined,
  currency = 'EUR',
  fractionDigits?: { minimumFractionDigits?: number; maximumFractionDigits?: number },
): string {
  const parsed = parseFiniteNumber(amount)
  if (parsed == null) {
    return missingPlaceholder()
  }
  return formatWithIntlCurrency(parsed, currency, fractionDigits)
}

export function formatPercent(
  value: number | null | undefined,
  options?: { minimumFractionDigits?: number; maximumFractionDigits?: number },
): string {
  if (value == null || !Number.isFinite(value)) {
    return missingPlaceholder()
  }
  const formatted = formatWithIntlNumber(value, {
    minimumFractionDigits: options?.minimumFractionDigits,
    maximumFractionDigits: options?.maximumFractionDigits ?? 1,
  })
  return `${formatted} %`
}

/**
 * Stored tax rate (percent points) in the UI language, all stored decimals kept: DE "20,5 %", EN "20.5%".
 * Values that are not numbers are shown as stored.
 */
export function formatTaxRatePercent(rate: number | string, language: string = 'de'): string {
  const parsed = Number(rate)
  if (typeof rate === 'string' && (rate.trim() === '' || !Number.isFinite(parsed))) return rate
  if (!Number.isFinite(parsed)) return String(rate)
  if (language.startsWith('en')) {
    return `${formatWithIntlNumberInLocale(parsed, 'en-GB', { maximumFractionDigits: 20 })}%`
  }
  return `${formatWithIntlNumberInLocale(parsed, FORMAT_LOCALE, { maximumFractionDigits: 20 })} %`
}

/** Calendar ISO date (`YYYY-MM-DD`) without local timezone day shift. */
export function formatIsoDateOnly(
  value: string | null | undefined,
  options?: { timeZone?: string },
): string {
  if (!value) {
    return missingPlaceholder()
  }
  const { year, month, day } = parseIsoDateOnly(value.slice(0, 10))
  const utc = Date.UTC(year, month - 1, day, 12, 0, 0)
  return formatDate(new Date(utc), options)
}

/** Calendar month (`YYYY-MM`) as printed on the Pickerl sticker: `MM/YYYY`. */
export function formatIsoMonth(value: string | null | undefined): string {
  const match = value ? /^(\d{4})-(\d{2})/.exec(value) : null
  return match ? `${match[2]}/${match[1]}` : (value ?? missingPlaceholder())
}

/** Calendar ISO date in the UI language: `05.03.2018` (de-AT) or `05/03/2018` (en-GB). */
export function formatIsoDateOnlyLocalized(value: string | null | undefined, language: string = 'de'): string {
  if (!value || !language.startsWith('en')) return formatIsoDateOnly(value)
  const { year, month, day } = parseIsoDateOnly(value.slice(0, 10))
  return formatWithIntlDateTimeInLocale(new Date(Date.UTC(year, month - 1, day, 12)), 'en-GB', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

/** `01.02.` (de-AT) or `01/02` (en-GB) of a calendar ISO date. */
export function formatDayMonth(value: string, language: string): string {
  const [, month, day] = value.slice(0, 10).split('-')
  return language.startsWith('en') ? `${day}/${month}` : `${day}.${month}.`
}

/** Month of a calendar ISO date: `Jänner` (de-AT) or `January`. */
export function formatMonthName(value: string, language: string): string {
  const { year, month } = parseIsoDateOnly(value.slice(0, 10))
  return formatWithIntlDateTimeInLocale(new Date(Date.UTC(year, month - 1, 15)), language.startsWith('en') ? 'en-GB' : 'de-AT', {
    month: 'long',
    timeZone: 'UTC',
  })
}

export function formatDate(
  value: Date | string | null | undefined,
  options?: { timeZone?: string },
): string {
  const date = toDate(value)
  if (!date) {
    return missingPlaceholder()
  }
  const timeZone = options?.timeZone ?? DEFAULT_TIME_ZONE
  return formatWithIntlDateTimeInZone(date, timeZone, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  })
}

export function formatDateShort(
  value: Date | string | null | undefined,
  options?: { timeZone?: string },
): string {
  const date = toDate(value)
  if (!date) {
    return missingPlaceholder()
  }
  const timeZone = options?.timeZone ?? DEFAULT_TIME_ZONE
  return formatWithIntlDateTimeInZone(date, timeZone, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
}

/** Appointment window with weekday, date once: "Mo., 07.12., 08:00–10:00" (a second day is named in full). */
export function formatSlotRange(
  start: Date | string | null | undefined,
  end: Date | string | null | undefined,
  options?: { timeZone?: string },
): string {
  const from = toDate(start)
  const to = toDate(end)
  if (!from || !to) {
    return missingPlaceholder()
  }
  const timeZone = options?.timeZone ?? DEFAULT_TIME_ZONE
  const day = (date: Date) =>
    formatWithIntlDateTimeInZone(date, timeZone, { weekday: 'short', day: '2-digit', month: '2-digit' })
  const time = (date: Date) =>
    formatWithIntlDateTimeInZone(date, timeZone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  return day(from) === day(to)
    ? `${day(from)}, ${time(from)}–${time(to)}`
    : `${day(from)}, ${time(from)} – ${day(to)}, ${time(to)}`
}

export function formatIsoDateTimeInZone(
  value: Date | string | number | null | undefined,
  timeZone: string,
): string | null {
  const date =
    typeof value === 'number'
      ? new Date(value)
      : toDate(value)
  if (!date || Number.isNaN(date.getTime())) {
    return null
  }
  const parts = Object.fromEntries(
    formatToPartsInZone(date, timeZone, {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).map((part) => [part.type, part.value]),
  )
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`
}

export function formatDateUtcMedium(value: Date | string | null | undefined): string {
  const date = toDate(value)
  if (!date) {
    return missingPlaceholder()
  }
  return formatWithIntlDateTime(date, { dateStyle: 'medium', timeZone: 'UTC' })
}

export function formatDateTime(
  value: Date | string | null | undefined,
  options?: { timeZone?: string },
): string {
  const date = toDate(value)
  if (!date) {
    return missingPlaceholder()
  }
  const timeZone = options?.timeZone ?? DEFAULT_TIME_ZONE
  return formatWithIntlDateTimeInZone(date, timeZone, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/**
 * Date and time in the given UI language (AUT-3884): English writes the month out ("3 January 2027,
 * 18:00"), so it cannot be read as 1 March. German keeps the `formatDateTime` form.
 */
export function formatDateTimeInLanguage(value: Date | string | null | undefined, language: string): string {
  const date = toDate(value)
  if (!date || !language.startsWith('en')) {
    return formatDateTime(value)
  }
  const day = formatWithIntlDateTimeInLocale(date, 'en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: DEFAULT_TIME_ZONE,
  })
  return `${day}, ${formatTimeInZone(date.toISOString(), DEFAULT_TIME_ZONE)}`
}

export function formatTimeInZone(
  isoInstant: string | null | undefined,
  timeZone: string,
): string | null {
  const date = toDate(isoInstant)
  if (!date) {
    return null
  }
  return formatWithIntlDateTimeInZone(date, timeZone, {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
}

export function formatHours(value: number, suffix = ' h'): string {
  return `${formatWithIntlNumber(value, { maximumFractionDigits: 2 })}${suffix}`
}

export function formatDateLabel(isoDate: string, timeZone: string): string {
  const { year, month, day } = parseIsoDateOnly(isoDate)
  const utc = Date.UTC(year, month - 1, day, 12, 0, 0)
  return formatWithIntlDateTimeInZone(new Date(utc), timeZone, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

export function formatWeekdayShort(isoDate: string): string {
  const { year, month, day } = parseIsoDateOnly(isoDate)
  return formatWithIntlDateTimeInZone(new Date(Date.UTC(year, month - 1, day, 12, 0, 0)), 'UTC', { weekday: 'short' })
}

/**
 * Parts of a calendar ISO date in the UI language (en-GB for English, Austrian German otherwise), e.g. only the
 * weekday or the month. Formatted at noon UTC, so the date never shifts.
 */
export function formatIsoDatePartsLocalized(
  isoDate: string,
  language: string,
  options: Pick<Intl.DateTimeFormatOptions, 'weekday' | 'day' | 'month' | 'year'>,
): string {
  const { year, month, day } = parseIsoDateOnly(isoDate)
  return formatWithIntlDateTimeInLocale(
    new Date(Date.UTC(year, month - 1, day, 12, 0, 0)),
    language.startsWith('en') ? 'en-GB' : FORMAT_LOCALE,
    { ...options, timeZone: 'UTC' },
  )
}

/** Long weekday date of a calendar ISO date in the UI language, e.g. "Montag, 14. Dezember 2026". */
export function formatIsoDateLong(isoDate: string, language: string = 'de'): string {
  const { year, month, day } = parseIsoDateOnly(isoDate)
  return formatWithIntlDateTimeInLocale(
    new Date(Date.UTC(year, month - 1, day, 12, 0, 0)),
    language === 'en' ? 'en-GB' : FORMAT_LOCALE,
    { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' },
  )
}

export function formatMonthYear(date: Date, timeZone: string): string {
  return formatWithIntlDateTimeInZone(date, timeZone, { month: 'long', year: 'numeric' })
}

export function formatOdometerKm(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) {
    return missingPlaceholder()
  }
  return `${formatWithIntlNumber(value)} km`
}

/** Mileage with thousands separator and unit: DE "35.120 km", EN "35,120 km". de-DE because de-AT groups with a space. */
export function formatMileageKm(value: number | string, language: string = 'de'): string {
  const parsed = parseFiniteNumber(value)
  if (parsed == null) return String(value)
  const locale = language.startsWith('en') ? 'en-GB' : 'de-DE'
  return `${formatWithIntlNumberInLocale(parsed, locale, {})} km`
}
