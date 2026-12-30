import type { components } from '@/api/generated/openapi'

type Wheel = components['schemas']['CreateTyreWheelDto']
type Recorded = Pick<Wheel, 'position' | 'season'>

/** Wheels recorded with another season than `season`; the spare does not count. */
export function otherSeasonWheels(wheels: readonly Recorded[] | undefined, season: Wheel['season']): Recorded[] {
  return (wheels ?? []).filter((wheel) => wheel.position !== 'SPARE' && wheel.season !== season)
}

/** The flag the API wants before it stores wheels of another season than the set's. */
export function confirmsSeasonMismatch(wheels: readonly Recorded[] | undefined, season: Wheel['season'] | '' | undefined): true | undefined {
  return season && otherSeasonWheels(wheels, season).length > 0 ? true : undefined
}
