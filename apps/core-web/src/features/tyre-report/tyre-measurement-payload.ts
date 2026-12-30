import type { FieldPath, UseFormReturn } from 'react-hook-form'
import type { components } from '@/api/generated/openapi'
import { getBadRequestFields, normalizeApiError, translateApiError } from '@/api/api-error'
import type { Season, TyreMeasurementValues, WheelValues } from './tyre-axle-model'

export type Payload = components['schemas']['CreateTyreMeasurementDto']
type Wheel = components['schemas']['CreateTyreWheelDto']
type Measurement = components['schemas']['TyreMeasurementResponseDto']
type FormPath = FieldPath<TyreMeasurementValues>

export const POSITIONS = ['FL', 'FR', 'RL', 'RR'] as const

export function newWheel(position: Wheel['position'], initial?: Measurement): WheelValues {
  const base: WheelValues = {
    position,
    treadInnerMm: undefined,
    treadMiddleMm: undefined,
    treadOuterMm: undefined,
    construction: 'RADIAL',
    winterMarking: 'NONE',
    brand: '',
    model: '',
    size: '',
    dot: '',
  }
  const previous = initial?.wheels.find((wheel) => wheel.position === position)
  if (!previous) return base
  return {
    ...base,
    construction: previous.construction,
    winterMarking: previous.winterMarking,
    brand: previous.brand,
    model: previous.model,
    size: previous.size,
    dot: previous.dot,
  }
}

/** The set's season is inherited by every wheel; a caller can propose one (mounted set, else calendar), else the last measurement does. Without any, the form asks. */
export function getInitialFormValues(
  initial?: Measurement,
  season?: Season,
  suggestedSeason?: Season,
  positions: readonly Wheel['position'][] = POSITIONS,
): TyreMeasurementValues {
  return {
    weightClass: initial?.weightClass ?? 'UP_TO_3500_KG',
    season: season ?? suggestedSeason ?? initial?.wheels[0]?.season ?? '',
    wheels: positions.map((position) => newWheel(position, initial)),
  }
}

function isTreadValue(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

export function hasCompleteTreads(wheels: WheelValues[]): boolean {
  return wheels.every((wheel) => {
    if (!isTreadValue(wheel.treadMiddleMm)) return false
    return isTreadValue(wheel.treadInnerMm) === isTreadValue(wheel.treadOuterMm)
  })
}

function toCaptureWheel(wheel: WheelValues, season: Season): Wheel {
  const captured = { ...wheel, season, treadMiddleMm: wheel.treadMiddleMm as number } as Wheel
  if (!isTreadValue(captured.treadInnerMm)) delete captured.treadInnerMm
  if (!isTreadValue(captured.treadOuterMm)) delete captured.treadOuterMm
  if (!captured.unevenWear) delete captured.unevenWear
  return captured
}

export function toPayload(values: TyreMeasurementValues): Payload {
  return {
    weightClass: values.weightClass,
    wheels: values.wheels.map((wheel) => toCaptureWheel(wheel, values.season as Season)),
  }
}

const WHEEL_FIELD = /^wheels\.(\d+)\.(treadInnerMm|treadMiddleMm|treadOuterMm|unevenWear|dot|season|construction|winterMarking|brand|model|size)$/

function getServerFieldPath(path: string, body: Payload): FormPath | null {
  if (path === 'weightClass') return path
  const match = WHEEL_FIELD.exec(path)
  if (!match || !body.wheels[Number(match[1])]) return null
  if (match[2] === 'season') return 'season'
  return `wheels.${Number(match[1])}.${match[2]}` as FormPath
}

function getServerFieldErrors(error: unknown, body: Payload, invalidMessage: string) {
  const normalized = normalizeApiError(error)
  const dotIndex = body.wheels.findIndex((wheel) => wheel.position === normalized?.params.position)
  if (normalized?.code?.startsWith('TYRE_DOT_') && dotIndex >= 0) {
    return [{ path: `wheels.${dotIndex}.dot` as FormPath, message: translateApiError(error) }]
  }
  return getBadRequestFields(error)
    .map((path) => getServerFieldPath(path, body))
    .filter((path): path is FormPath => path !== null)
    .map((path) => ({ path, message: invalidMessage }))
}

/** Marks field errors on the form (values stay) and says what should receive focus: the first field error or the form error. */
export function applyServerErrors(
  error: unknown,
  payload: Payload,
  form: UseFormReturn<TyreMeasurementValues>,
  invalidMessage: string,
): 'field' | 'root' {
  const fieldErrors = getServerFieldErrors(error, payload, invalidMessage)
  for (const { path, message } of fieldErrors) form.setError(path, { message })
  if (fieldErrors.length > 0) return 'field'
  form.setError('root', { message: translateApiError(error) })
  return 'root'
}
