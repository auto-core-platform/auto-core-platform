import type { components } from '@/api/generated/openapi'
import type { TyreSet } from '@/api/tyre-storage'
import { parseOdometer } from './odometer-input'

type Season = components['schemas']['TyreSeason']
type SwapBody = components['schemas']['TyreSetSwapDto']

export const NEW_SET = 'new'

/** The set that comes off the shelf. The oldest planned swap first: that one is due. */
export function pickOutgoingSet(sets: readonly TyreSet[]): TyreSet | undefined {
  return sets
    .filter((set) => set.status === 'IN_STORAGE')
    .sort((a, b) => (a.plannedSwapOn ?? '9999').localeCompare(b.plannedSwapOn ?? '9999'))[0]
}

/** The set that is taken off the vehicle gets the opposite season of the one that goes on. */
export function oppositeSeason(season: Season | undefined): Season | '' {
  if (season === 'WINTER') return 'SUMMER'
  if (season === 'SUMMER') return 'WINTER'
  return ''
}

/** An existing set that is on the vehicle (preferably of the opposite season), otherwise a new one. */
export function pickIncoming(sets: readonly TyreSet[], outgoing: TyreSet | undefined): string {
  const onVehicle = sets.filter((set) => set.status === 'ON_VEHICLE' && set.id !== outgoing?.id)
  const opposite = onVehicle.find((set) => set.season === oppositeSeason(outgoing?.season))
  return (opposite ?? (onVehicle.length === 1 ? onVehicle[0] : undefined))?.id ?? NEW_SET
}

export type SwapDraft = {
  outgoingId: string
  /** `NEW_SET` or the id of a set that is on the vehicle. */
  incomingId: string
  season: Season | ''
  label: string
  locationId: string
  binLabel: string
  /** Picked in this dialog; `''` keeps what the incoming set already has. */
  rimType: components['schemas']['TyreRimType'] | ''
  odometer: string
}

export function isSwapValid(draft: SwapDraft): boolean {
  if (!draft.outgoingId || !draft.locationId || !parseOdometer(draft.odometer).valid) return false
  return draft.incomingId !== NEW_SET || Boolean(draft.season && draft.label.trim())
}

type BodyContext = { workshopOrderId: string; customerId: string; vehicleId: string }

export function buildSwapBody(draft: SwapDraft, ctx: BodyContext): SwapBody {
  const shared = {
    workshopOrderId: ctx.workshopOrderId,
    outgoingId: draft.outgoingId,
    locationId: draft.locationId,
    binLabel: draft.binLabel.trim() || undefined,
    odometer: parseOdometer(draft.odometer).value,
    rimType: draft.rimType || undefined,
  }
  if (draft.incomingId !== NEW_SET) return { ...shared, incomingId: draft.incomingId }
  return {
    ...shared,
    newSet: {
      customerId: ctx.customerId,
      vehicleId: ctx.vehicleId,
      label: draft.label.trim(),
      season: draft.season as Season,
      tyreCount: 4,
    },
  }
}
