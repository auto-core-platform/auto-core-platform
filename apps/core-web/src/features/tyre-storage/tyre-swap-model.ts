import type { components } from '@/api/generated/openapi'
import type { TyreSet } from '@/api/tyre-storage'
import { parseOdometer } from './odometer-input'

type Season = components['schemas']['TyreSeason']
type SwapBody = components['schemas']['TyreSetSwapDto']
type Measurement = components['schemas']['CreateTyreMeasurementDto']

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
  /** Storage fee position on the order; only sent while the fee is offered. */
  billStorageFee: boolean
}

type BlockedBin = { blocked: boolean; pending: boolean }

/** State of the detail lookup the safety warning of the outgoing set comes from. */
export type OutgoingCheck = 'pending' | 'failed' | 'ready'

type BlockedReasonKey =
  | 'tyreStorage.swap.outgoingRequired'
  | 'tyreStorage.swap.checkPending'
  | 'tyreStorage.swap.checkFailed'
  | 'tyreStorage.einlagern.errors.season'
  | 'tyreStorage.einlagern.errors.label'
  | 'tyreStorage.einlagern.errors.rack'
  | 'tyreStorage.einlagern.reason.binPending'
  | 'tyreStorage.einlagern.reason.binOccupied'
  | 'tyreStorage.actionDialog.odometerInvalid'

/** What the user still has to fix before the swap can be booked (i18n key in `inventory`), or null. */
export function swapBlockedReason(draft: SwapDraft, bin: BlockedBin, check: OutgoingCheck = 'ready'): BlockedReasonKey | null {
  const isNew = draft.incomingId === NEW_SET
  if (!draft.outgoingId) return 'tyreStorage.swap.outgoingRequired'
  if (check === 'pending') return 'tyreStorage.swap.checkPending'
  if (check === 'failed') return 'tyreStorage.swap.checkFailed'
  if (isNew && !draft.season) return 'tyreStorage.einlagern.errors.season'
  if (isNew && !draft.label.trim()) return 'tyreStorage.einlagern.errors.label'
  if (!draft.locationId) return 'tyreStorage.einlagern.errors.rack'
  if (bin.pending) return 'tyreStorage.einlagern.reason.binPending'
  if (bin.blocked) return 'tyreStorage.einlagern.reason.binOccupied'
  return parseOdometer(draft.odometer).valid ? null : 'tyreStorage.actionDialog.odometerInvalid'
}

type BodyContext = { workshopOrderId: string; customerId: string; vehicleId: string }

/** What the swap records besides the places: the warning note, the measured wheels and the storage fee. */
export type SwapExtras = { note?: string; measurement?: Measurement; billFee?: boolean; confirmOtherOwner?: boolean; confirmSeasonMismatch?: boolean }

export function buildSwapBody(draft: SwapDraft, ctx: BodyContext, { note, measurement, billFee, confirmOtherOwner, confirmSeasonMismatch }: SwapExtras = {}): SwapBody {
  const shared = {
    workshopOrderId: ctx.workshopOrderId,
    confirmOtherOwner: confirmOtherOwner || undefined,
    outgoingId: draft.outgoingId,
    locationId: draft.locationId,
    binLabel: draft.binLabel.trim() || undefined,
    odometer: parseOdometer(draft.odometer).value,
    note: note || undefined,
    billStorageFee: billFee || undefined,
    wheels: measurement?.wheels,
    confirmSeasonMismatch: confirmSeasonMismatch || undefined,
    weightClass: measurement?.weightClass,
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
      tyreCount: measurement?.wheels.length ?? 4,
    },
  }
}
