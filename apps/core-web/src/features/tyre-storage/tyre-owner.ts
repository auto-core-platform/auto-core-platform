import type { TFunction } from 'i18next'
import type { TyrePrepareItem } from '@/api/tyre-prepare'
import type { TyreSet } from '@/api/tyre-storage'

/** AUT-4161: a set that belongs to another customer than the one it is handled for. */
export type TyreOwnerNotice = {
  /** Absent without `customer.read`. */
  name?: string
  /** The owner no longer holds the vehicle. */
  previous: boolean
}

type OwnedSet = Pick<TyreSet, 'customerId' | 'customerName' | 'otherHolder'>

/** Same rule as the API: the order's customer is the reference, without an order the vehicle's holder. */
export function tyreOwnerNotice(set: OwnedSet | undefined, orderCustomerId?: string | null): TyreOwnerNotice | null {
  if (!set) return null
  const other = orderCustomerId && set.customerId ? set.customerId !== orderCustomerId : set.otherHolder === true
  if (!other) return null
  return { name: set.customerName?.trim() || undefined, previous: set.otherHolder === true }
}

/** The prepare list carries the API's finding per row. */
export function prepareOwnerNotice(other: TyrePrepareItem['otherOwner']): TyreOwnerNotice | null {
  return other ? { name: other.name, previous: other.previousOwner } : null
}

export function tyreOwnerText(notice: TyreOwnerNotice, t: TFunction<'inventory'>): string {
  if (notice.name) {
    return t(notice.previous ? 'tyreStorage.owner.belongsToPrevious' : 'tyreStorage.owner.belongsTo', { name: notice.name })
  }
  return t(notice.previous ? 'tyreStorage.owner.previousUnnamed' : 'tyreStorage.owner.otherUnnamed')
}
