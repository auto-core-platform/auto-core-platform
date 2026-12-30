import { confirmsSeasonMismatch } from '@/features/tyre-report/wheel-season'
import { formatLocalDateInZone } from '@/lib/format'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n'
import { generateId } from '@/lib/id'
import type { components } from '@/api/generated/openapi'
import type { Customer } from '@/api/types'
import type { TyreSet } from '@/api/tyre-storage'
import { parseOdometer } from './odometer-input'

type Season = components['schemas']['TyreSeason']
type Measurement = components['schemas']['TyreMeasurementResponseDto']
type CreateBody = components['schemas']['CreateTyreSetDto']
type CheckInBody = components['schemas']['TyreSetLocationActionDto']
type SwapSettings = Pick<
  components['schemas']['TyreStorageSettingsResponseDto'],
  'summerSwapMonth' | 'summerSwapDay' | 'winterSwapMonth' | 'winterSwapDay'
>

export const LAST_LOCATION_STORAGE_KEY = 'tyre-storage:last-location-id'

export type EinlagernDraft = {
  customer: Customer | null
  vehicleId: string
  label: string
  labelEdited: boolean
  season: Season | ''
  plannedSwapOn: string
  plannedSwapEdited: boolean
  locationId: string
  binLabel: string
  /** Picked in this dialog; `''` keeps what the set already has. */
  rimType: components['schemas']['TyreRimType'] | ''
  workshopOrderId: string
  odometer: string
  /** The user typed a km value: an order change no longer replaces it. */
  odometerEdited: boolean
  /** Storage fee position on the order; only sent while the fee is offered. */
  billStorageFee: boolean
  /** The user accepted a second stored set of the same season for this vehicle. */
  duplicateConfirmed: boolean
}

export type EinlagernStep = 'set' | 'measurement' | 'storage'
export const EINLAGERN_STEPS: readonly EinlagernStep[] = ['set', 'measurement', 'storage']

const SEASON_LABEL_KEY = {
  WINTER: 'tyreStorage.list.filters.winter',
  SUMMER: 'tyreStorage.list.filters.summer',
  ALL_SEASON: 'tyreStorage.list.filters.allSeason',
} as const

export function seasonLabelKey(season: Season) {
  return SEASON_LABEL_KEY[season]
}

/**
 * Season of the wheels that usually go into storage at this time of year: the winter wheels at the spring change
 * (March to August), the summer wheels at the autumn change.
 */
export function seasonToStore(today = new Date()): Season {
  const month = Number(formatLocalDateInZone(today, DEFAULT_TIME_ZONE).slice(5, 7))
  return month >= 3 && month <= 8 ? 'WINTER' : 'SUMMER'
}

/** The first step whose required fields are missing, so a save attempt can jump there. */
export function firstInvalidStep(draft: EinlagernDraft, existing: boolean, needsConfirm = false, binBlocked = false): EinlagernStep | null {
  if (!isSetStepValid(draft, existing) || (needsConfirm && !draft.duplicateConfirmed)) return 'set'
  return isStorageStepValid(draft) && !binBlocked ? null : 'storage'
}

export function readLastLocationId(): string {
  try {
    return window.localStorage.getItem(LAST_LOCATION_STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

export function writeLastLocationId(locationId: string): void {
  try {
    window.localStorage.setItem(LAST_LOCATION_STORAGE_KEY, locationId)
  } catch {
    // Storage can be blocked; the preselection is only a convenience.
  }
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

/** Next calendar occurrence (today included) of the configured swap day, as an ISO date. */
function nextOccurrence(month: number, day: number, today: Date): string {
  const thisYear = today.getFullYear()
  const todayIso = `${thisYear}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`
  const candidate = `${thisYear}-${pad(month)}-${pad(day)}`
  return candidate >= todayIso ? candidate : `${thisYear + 1}-${pad(month)}-${pad(day)}`
}

/** The stored set returns to the vehicle on the season's swap day. All-season sets have no swap day. */
export function suggestPlannedSwapOn(season: Season | '', settings: SwapSettings | undefined, today = new Date()): string {
  if (!settings) return ''
  if (season === 'WINTER') return nextOccurrence(settings.winterSwapMonth, settings.winterSwapDay, today)
  if (season === 'SUMMER') return nextOccurrence(settings.summerSwapMonth, settings.summerSwapDay, today)
  return ''
}

export function suggestLabel(seasonLabel: string, plate?: string | null): string {
  return [seasonLabel, plate].filter(Boolean).join(' ')
}

/** Brand, model, size and DOT come from the newest measurement of the vehicle's sets of the same season. */
export function pickPrefillMeasurement(sets: readonly TyreSet[], season: Season | '', excludeSetId?: string): Measurement | undefined {
  if (!season) return undefined
  return sets
    .filter((set) => set.season === season && set.id !== excludeSetId && set.latestMeasurement)
    .map((set) => set.latestMeasurement as Measurement)
    .sort((a, b) => b.measuredAt.localeCompare(a.measuredAt))[0]
}

/** Sets of the vehicle in the chosen season that are stored or on the vehicle (a new set would duplicate them). */
export function pickSameSeasonSets(sets: readonly TyreSet[], season: Season | '', excludeSetId?: string): TyreSet[] {
  if (!season) return []
  return sets.filter((set) => set.season === season && set.id !== excludeSetId && (set.status === 'IN_STORAGE' || set.status === 'ON_VEHICLE'))
}

function isSetStepValid(draft: EinlagernDraft, existing: boolean): boolean {
  if (existing) return true
  return Boolean(draft.customer?.id && draft.vehicleId && draft.label.trim() && draft.season)
}

export function isStorageStepValid(draft: EinlagernDraft): boolean {
  return Boolean(draft.locationId) && parseOdometer(draft.odometer).valid
}

function storageFields(draft: EinlagernDraft, billFee: boolean) {
  return {
    locationId: draft.locationId,
    binLabel: draft.binLabel.trim() || undefined,
    rimType: draft.rimType || undefined,
    workshopOrderId: draft.workshopOrderId || undefined,
    billStorageFee: billFee || undefined,
    odometer: parseOdometer(draft.odometer).value,
  }
}

export function buildCreateBody(draft: EinlagernDraft, measurement: components['schemas']['CreateTyreMeasurementDto'], billFee = false): CreateBody {
  return {
    customerId: draft.customer?.id ?? '',
    vehicleId: draft.vehicleId,
    label: draft.label.trim(),
    season: draft.season as Season,
    tyreCount: measurement.wheels.length,
    plannedSwapOn: draft.plannedSwapOn || undefined,
    ...storageFields(draft, billFee),
    wheels: measurement.wheels,
    weightClass: measurement.weightClass,
    confirmSeasonMismatch: confirmsSeasonMismatch(measurement.wheels, draft.season),
  }
}

export function buildCheckInBody(draft: EinlagernDraft, measurement: components['schemas']['CreateTyreMeasurementDto'], billFee = false): CheckInBody {
  return {
    ...storageFields(draft, billFee),
    tyreCount: measurement.wheels.length,
    wheels: measurement.wheels,
    weightClass: measurement.weightClass,
    confirmSeasonMismatch: confirmsSeasonMismatch(measurement.wheels, draft.season),
  }
}

export function newIdempotencyKey(): string {
  return generateId()
}
