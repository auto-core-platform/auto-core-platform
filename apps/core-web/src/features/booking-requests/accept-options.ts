import type { BookingRequestMatch } from '@/api/online-booking'
import { customerName, isOtherPersonOnEmail, type AcceptSelection, type Requester } from './accept-selection'

export const NEW_KEY = 'new'

export type ChoiceOption = {
  key: string
  label: string
  detail?: string
  note?: string
  href?: string
}

export type ChoiceCopy = {
  blocked: string
  ownerOther: string
  createNew: string
  nameDiffers: string
  /** AUT-3780: "Halter von W-12345AB: Max Mustermann". */
  holder: (plate: string, owner: string) => string
}

type MatchVehicle = NonNullable<BookingRequestMatch['vehicle']>

function vehicleDetail(vehicle: MatchVehicle, copy: ChoiceCopy): string | undefined {
  const holder = vehicle.ownerName ? copy.holder(vehicle.plate ?? vehicle.id, vehicle.ownerName) : null
  return [holder, vehicle.label].filter(Boolean).join(' · ') || undefined
}

function customerOption(customer: BookingRequestMatch['candidates'][number], copy: ChoiceCopy, requester: Requester): ChoiceOption {
  const notes = [
    customer.blockLevel !== 'NONE' ? copy.blocked : null,
    isOtherPersonOnEmail(customer, requester) ? copy.nameDiffers : null,
  ]
  return {
    key: customer.id,
    label: customerName(customer),
    note: notes.filter(Boolean).join(' · ') || undefined,
    detail: [customer.email, customer.phone].filter(Boolean).join(' · '),
    href: `/customers/${customer.id}`,
  }
}

/** Suggested customers, a searched one and the explicit "new" choice. */
export function customerOptions(
  match: BookingRequestMatch,
  selection: AcceptSelection,
  copy: ChoiceCopy,
  requester: Requester,
): ChoiceOption[] {
  const known = [...(match.customer ? [match.customer] : []), ...match.candidates].map((c) => customerOption(c, copy, requester))
  const picked = selection.customer?.kind === 'existing' ? selection.customer : null
  const searched = picked && !known.some((option) => option.key === picked.id)
  return [
    ...known,
    ...(searched ? [{ key: picked.id, label: picked.name, href: `/customers/${picked.id}` }] : []),
    // Always offered: another person may book with a known e-mail (AUT-3779).
    { key: NEW_KEY, label: copy.createNew },
  ]
}

/** The plate's vehicle (flagged when another owner holds it), a searched one, and "new" only for an unknown plate. */
export function vehicleOptions(match: BookingRequestMatch, selection: AcceptSelection, copy: ChoiceCopy): ChoiceOption[] {
  const suggested = match.vehicle
  const picked = selection.vehicle?.kind === 'existing' ? selection.vehicle : null
  const searched = picked && picked.id !== suggested?.id
  return [
    ...(suggested
      ? [
          {
            key: suggested.id,
            label: suggested.plate ?? suggested.id,
            note: match.vehicleStatus === 'OTHER_OWNER' ? copy.ownerOther : undefined,
            detail: vehicleDetail(suggested, copy),
            href: `/vehicles/${suggested.id}`,
          },
        ]
      : []),
    ...(searched ? [{ key: picked.id, label: picked.label, href: `/vehicles/${picked.id}` }] : []),
    ...(suggested ? [] : [{ key: NEW_KEY, label: copy.createNew }]),
  ]
}

export function selectedKey(choice: { kind: 'existing'; id: string } | { kind: 'new' } | null): string | null {
  if (!choice) return null
  return choice.kind === 'existing' ? choice.id : NEW_KEY
}
