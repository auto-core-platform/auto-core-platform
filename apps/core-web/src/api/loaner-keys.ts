/** Query keys of the loaner queries, apart from the hooks so that other resources can invalidate them without an import cycle. */
export type ListLoanerFleetOptions = {
  includeInactive?: boolean
}

export const loanerKeys = {
  all: ['loaner'] as const,
  fleet: (options?: ListLoanerFleetOptions) =>
    [...loanerKeys.all, 'fleet', options] as const,
  fleetDetail: (id: string) => [...loanerKeys.all, 'fleet', id] as const,
  availability: (from: string, to: string, asOf?: string) =>
    [...loanerKeys.all, 'availability', from, to, asOf ?? ''] as const,
  bookings: (loanerVehicleId?: string) =>
    [...loanerKeys.all, 'bookings', loanerVehicleId ?? 'all'] as const,
  bookingHistory: (loanerVehicleId: string) =>
    [...loanerKeys.all, 'booking-history', loanerVehicleId] as const,
  booking: (id: string) => [...loanerKeys.all, 'booking', id] as const,
  bookingsAt: (loanerVehicleId: string, at: string) =>
    [...loanerKeys.all, 'bookings-at', loanerVehicleId, at] as const,
  damages: (vehicleId: string) => [...loanerKeys.all, 'damages', vehicleId] as const,
  bookingDamages: (bookingId: string) => [...loanerKeys.all, 'booking-damages', bookingId] as const,
  damagePhoto: (vehicleId: string, damageId: string) =>
    [...loanerKeys.all, 'damage-photo', vehicleId, damageId] as const,
  lastReturn: (id: string) => [...loanerKeys.all, 'last-return', id] as const,
  lastOdometer: (id: string) => [...loanerKeys.all, 'last-odometer', id] as const,
  returnCost: (id: string, returnedAt = '') => [...loanerKeys.all, 'return-cost', id, returnedAt] as const,
  overdue: (asOf?: string) => [...loanerKeys.all, 'overdue', asOf ?? ''] as const,
  notPickedUp: (asOf?: string) => [...loanerKeys.all, 'not-picked-up', asOf ?? ''] as const,
}
