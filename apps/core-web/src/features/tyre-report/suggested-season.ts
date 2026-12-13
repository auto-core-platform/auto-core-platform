import { useMechanicTaskDetail } from '@/api/mechanic'
import { useTyreSetsByVehicle, type TyreSet } from '@/api/tyre-storage'
import type { components } from '@/api/generated/openapi'
import type { Season } from './tyre-axle-model'

type Measurement = components['schemas']['TyreMeasurementResponseDto']

/** Winter tyres from October to March, summer tyres otherwise. */
export function calendarSeason(date: Date): Season {
  const month = date.getMonth()
  return month >= 9 || month <= 2 ? 'WINTER' : 'SUMMER'
}

/** Mounted set ("Am Fahrzeug") > last measurement > time of year. The mechanic can still change it. */
export function pickSuggestedSeason({ sets, lastSeason, now }: { sets: TyreSet[]; lastSeason?: Season; now: Date }): Season {
  return sets.find((set) => set.status === 'ON_VEHICLE')?.season ?? lastSeason ?? calendarSeason(now)
}

/**
 * `ready` stays false until the vehicle's sets are known, so the form starts with the right season.
 * The vehicle comes from the mechanic's task (TECH may not read the office order), else from the last measurement.
 */
export function useSuggestedSeason({ taskId, lastMeasurement }: { taskId: string | null; lastMeasurement?: Pick<Measurement, 'vehicleId' | 'wheels'> }) {
  const task = useMechanicTaskDetail(taskId ?? '')
  const vehicleId = task.data?.vehicle.id ?? lastMeasurement?.vehicleId
  const sets = useTyreSetsByVehicle(vehicleId)
  const ready = !task.isLoading && !sets.isLoading
  return { ready, season: pickSuggestedSeason({ sets: sets.data?.data ?? [], lastSeason: lastMeasurement?.wheels[0]?.season, now: new Date() }) }
}
