import type {
  PlannerBookingDto,
  PlannerBookingWarningDto,
} from './dto/workshop-planner.dto.js';

function isScheduledWithMechanic(
  booking: PlannerBookingDto,
): booking is PlannerBookingDto & { mechanicId: string } {
  return booking.occupancyKind === 'BOOKING' && booking.mechanicId !== null;
}

function overlaps(a: PlannerBookingDto, b: PlannerBookingDto): boolean {
  return (
    a.scheduledStartAt < b.scheduledEndAt &&
    b.scheduledStartAt < a.scheduledEndAt
  );
}

/**
 * Flags scheduled bookings whose mechanic is booked on another order at the same time (on any bay).
 * Never rejects: parallel short jobs are real, so the conflict is only reported on both bookings.
 * Operates on the loaded range only; ISO timestamps compare lexicographically.
 */
export function withMechanicOverlapWarnings(
  bookings: PlannerBookingDto[],
): PlannerBookingDto[] {
  const byMechanic = new Map<string, PlannerBookingDto[]>();
  for (const booking of bookings.filter(isScheduledWithMechanic)) {
    const group = byMechanic.get(booking.mechanicId) ?? [];
    group.push(booking);
    byMechanic.set(booking.mechanicId, group);
  }
  return bookings.map((booking) => {
    if (!isScheduledWithMechanic(booking)) {
      return booking;
    }
    const warnings = (byMechanic.get(booking.mechanicId) ?? [])
      .filter((other) => other.orderId !== booking.orderId)
      .filter((other) => overlaps(booking, other))
      .map((other): PlannerBookingWarningDto => ({
        type: 'MECHANIC_OVERLAP',
        orderId: other.orderId,
        orderNumber: other.orderNumber,
        mechanicName: booking.mechanicName ?? '',
      }));
    return warnings.length ? { ...booking, warnings } : booking;
  });
}
