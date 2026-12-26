import type { ArrivalCandidate, ArrivalOrigin, CreateArrivalCheckInput } from '@/api/vehicle-arrival'

export const ARRIVAL_MAX_DAMAGES = 6

export type ArrivalDamageDraft = { key: string; place: string; note: string; photo?: string }

export type ArrivalForm = {
  origin: ArrivalOrigin
  carrierId: string
  mileage: string
  keyCount: string
  papers: 'yes' | 'no' | ''
  damages: ArrivalDamageDraft[]
  missing: string[]
  otherMissing: string
  driverName: string
}

export function emptyArrivalForm(vehicle: Pick<ArrivalCandidate, 'mileage' | 'trade_in'>): ArrivalForm {
  return {
    origin: vehicle.trade_in ? 'TRADE_IN' : 'DELIVERY',
    carrierId: '',
    mileage: vehicle.mileage == null ? '' : String(vehicle.mileage),
    keyCount: '',
    papers: '',
    damages: [],
    missing: [],
    otherMissing: '',
    driverName: '',
  }
}

function wholeNumber(value: string): number | undefined {
  const trimmed = value.trim()
  return /^\d{1,7}$/.test(trimmed) ? Number(trimmed) : undefined
}

export function missingItems(form: Pick<ArrivalForm, 'missing' | 'otherMissing'>): string[] {
  const other = form.otherMissing.trim()
  return other ? [...form.missing, other] : form.missing
}

/** A damage without a place cannot be saved; the page says so instead of dropping it. */
export function hasDamageWithoutPlace(form: Pick<ArrivalForm, 'damages'>): boolean {
  return form.damages.some((damage) => damage.place.trim() === '')
}

export function photoCount(input: Pick<CreateArrivalCheckInput, 'damages'>): number {
  return input.damages?.filter((damage) => damage.photo_data_url).length ?? 0
}

export function buildAllOkInput(
  vehicle: Pick<ArrivalCandidate, 'id' | 'mileage' | 'trade_in'>,
  requestId: string,
): CreateArrivalCheckInput {
  return {
    client_request_id: requestId,
    vehicle_id: vehicle.id,
    origin: vehicle.trade_in ? 'TRADE_IN' : 'DELIVERY',
    mileage: vehicle.mileage ?? undefined,
  }
}

export function buildArrivalInput(
  form: ArrivalForm,
  vehicleId: string,
  requestId: string,
  signature: string | undefined,
): CreateArrivalCheckInput {
  return {
    client_request_id: requestId,
    vehicle_id: vehicleId,
    origin: form.origin,
    carrier_vendor_id: form.origin === 'DELIVERY' && form.carrierId ? form.carrierId : undefined,
    mileage: wholeNumber(form.mileage),
    key_count: wholeNumber(form.keyCount),
    papers_present: form.papers === '' ? undefined : form.papers === 'yes',
    missing_items: missingItems(form),
    damages: form.damages.map(({ place, note, photo }) => ({
      place: place.trim(),
      note: note.trim() || undefined,
      photo_data_url: photo,
    })),
    driver_name: form.driverName.trim() || undefined,
    signature_data_url: signature,
  }
}
