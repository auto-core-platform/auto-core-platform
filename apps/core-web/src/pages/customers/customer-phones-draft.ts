import { isValidCustomerPhone } from '@/components/customers/customer-field-rules'
import { isSamePhone, type CustomerPhoneNumber } from '@/lib/phone-digits'

/** One row of the editor; `key` stays with the row when others are removed. */
export type PhoneRow = { key: number; phone: string; kind: CustomerPhoneNumber['kind']; note: string }
export type PhoneRowError = 'invalid' | 'duplicate'
export type PhoneRowErrors = Record<number, PhoneRowError>

export const blankPhoneRow = (key: number): PhoneRow => ({ key, phone: '', kind: null, note: '' })

/** The stored numbers as rows; without one, a blank row to type into. */
export function toPhoneRows(stored: CustomerPhoneNumber[]): PhoneRow[] {
  if (stored.length === 0) return [blankPhoneRow(0)]
  return stored.map(({ phone, kind, note }, key) => ({ key, phone, kind, note: note ?? '' }))
}

const isBlankRow = ({ phone, kind, note }: PhoneRow) => !phone.trim() && !note.trim() && kind === null

/** The rows as they are sent: blank ones dropped, the preferred one first. */
export function rowsToSend(rows: PhoneRow[], preferredKey: number): PhoneRow[] {
  const filled = rows.filter((row) => !isBlankRow(row))
  return [
    ...filled.filter((row) => row.key === preferredKey),
    ...filled.filter((row) => row.key !== preferredKey),
  ]
}

export const toPhoneNumber = ({ phone, kind, note }: PhoneRow): CustomerPhoneNumber => ({
  phone: phone.trim(),
  kind,
  note: note.trim() || null,
})

/** A stored number stays valid as it is, so an old entry never blocks the other rows. */
export function findPhoneRowErrors(sent: PhoneRow[], stored: CustomerPhoneNumber[]): PhoneRowErrors {
  const known = new Set(stored.map((entry) => entry.phone.trim()))
  const errors: PhoneRowErrors = {}
  sent.forEach((row, index) => {
    const phone = row.phone.trim()
    if (!phone || (!known.has(phone) && !isValidCustomerPhone(phone))) errors[row.key] = 'invalid'
    else if (sent.slice(0, index).some((other) => isSamePhone(other.phone, phone))) errors[row.key] = 'duplicate'
  })
  return errors
}

/** The server names a refused number by its place in the sent list. */
export function readServerRowErrors(issues: { field: string; code?: string }[], sent: PhoneRow[]): PhoneRowErrors {
  const errors: PhoneRowErrors = {}
  for (const { field, code } of issues) {
    const index = /^phone_numbers\.(\d+)\.phone$/.exec(field)?.[1]
    const row = index === undefined ? undefined : sent[Number(index)]
    if (row) errors[row.key] = code === 'duplicate' ? 'duplicate' : 'invalid'
  }
  return errors
}
