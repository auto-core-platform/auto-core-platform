import type { Vendor } from '@/api/types'

export type VendorContact = NonNullable<Vendor['contacts']>[number]

type ContactsPayload = {
  email: string | null
  phone: string | null
  contacts: Array<{ name: string; role: string | null; phone: string | null; email: string | null }>
}

/** Only the changed fields are sent, with the values they were based on (AUT-3701). */
export type VendorContactsSave = Partial<ContactsPayload> & { expected: Partial<ContactsPayload> }

function blankToNull(value: string | null | undefined) {
  const trimmed = (value ?? '').trim()
  return trimmed ? trimmed : null
}

function hasValue(...values: Array<string | null | undefined>) {
  return values.some((value) => blankToNull(value) !== null)
}

/** Row indexes with input but neither name nor role: they cannot be saved and must not be dropped (AUT-3713). */
export function rowsWithoutNameOrRole(rows: VendorContact[]): number[] {
  return rows.flatMap((row, index) =>
    !hasValue(row.name, row.role) && hasValue(row.phone, row.email) ? [index] : [],
  )
}

/** Drops empty rows and blank optional fields before the contact list is sent. */
export function buildContactsPayload(email: string, phone: string, rows: VendorContact[]): ContactsPayload {
  return {
    email: blankToNull(email),
    phone: blankToNull(phone),
    contacts: rows
      .filter((row) => hasValue(row.name, row.role, row.phone, row.email))
      .map((row) => ({
        name: row.name.trim(),
        role: blankToNull(row.role),
        phone: blankToNull(row.phone),
        email: blankToNull(row.email),
      })),
  }
}

export function toContactsDraft(vendor: Vendor) {
  return { email: vendor.email ?? '', phone: vendor.phone ?? '', rows: vendor.contacts ?? [] }
}

function rowKey(row: VendorContact) {
  return JSON.stringify([row.name, row.role, row.phone, row.email].map(blankToNull))
}

/** Three-way merge: the stored list, minus the rows removed here, plus the rows added or edited here. */
export function mergeContactRows(base: VendorContact[], mine: VendorContact[], theirs: VendorContact[]): VendorContact[] {
  const baseKeys = new Set(base.map(rowKey))
  const mineKeys = new Set(mine.map(rowKey))
  const theirKeys = new Set(theirs.map(rowKey))
  return [
    ...theirs.filter((row) => !baseKeys.has(rowKey(row)) || mineKeys.has(rowKey(row))),
    ...mine.filter((row) => !baseKeys.has(rowKey(row)) && !theirKeys.has(rowKey(row))),
  ]
}
