import { LoanerVehicleStatus } from '@prisma/client';

/**
 * Status a loaner vehicle takes once its bookings are known: on loan while a booking is handed over,
 * waiting in PREPARATION after a return (when the vehicle asks for it) until someone sets it ready.
 */
export function resolveLoanerVehicleStatus(
  vehicle: { status: LoanerVehicleStatus; prepare_after_return: boolean },
  hasHandedOverBooking: boolean,
): LoanerVehicleStatus {
  if (hasHandedOverBooking) return LoanerVehicleStatus.ON_LOAN;
  if (vehicle.status === LoanerVehicleStatus.PREPARATION) {
    return LoanerVehicleStatus.PREPARATION;
  }
  const justReturned = vehicle.status === LoanerVehicleStatus.ON_LOAN;
  return justReturned && vehicle.prepare_after_return
    ? LoanerVehicleStatus.PREPARATION
    : LoanerVehicleStatus.AVAILABLE;
}
