import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';

export const PUBLIC_API_APPOINTMENT_INVALID = 'PUBLIC_API_APPOINTMENT_INVALID';
export const PUBLIC_API_SLOT_UNAVAILABLE = 'PUBLIC_API_SLOT_UNAVAILABLE';

export type PublicAppointmentInvalidReason =
  | 'OFF_GRID'
  | 'OUTSIDE_HOURS'
  | 'TOO_SOON'
  | 'TOO_FAR_AHEAD'
  | 'TYPE_INACTIVE'
  | 'DURATION_REQUIRED';

/** 422 with one reason (ADR-0042 section 4). */
export function appointmentInvalid(
  reason: PublicAppointmentInvalidReason,
): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: PUBLIC_API_APPOINTMENT_INVALID,
    reason,
    message: `${PUBLIC_API_APPOINTMENT_INVALID}: ${reason}`,
  });
}

/** 409 when no bay is free for the requested window. */
export function slotUnavailable(): ConflictException {
  return new ConflictException({
    code: PUBLIC_API_SLOT_UNAVAILABLE,
    message: `${PUBLIC_API_SLOT_UNAVAILABLE}: No bay is free for the requested window.`,
  });
}
