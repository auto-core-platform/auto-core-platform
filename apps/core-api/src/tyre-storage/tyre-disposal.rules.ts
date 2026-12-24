import {
  ConflictException,
  ForbiddenException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { TyreSetStatus } from '@prisma/client';

/** Days a verbally agreed disposal waits for an objection after the confirmation went out. */
export const VERBAL_OBJECTION_DAYS = 14;

/** How long the person who disposed of a set may take it back without the management. */
export const UNDO_WINDOW_MS = 15 * 60 * 1000;

/** `YYYY-MM-DD` of an instant in the site's time zone. */
export function localDay(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);
}

export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Only a set lying in storage can be disposed of; one on the vehicle has its own code. */
export function assertDisposable(status: TyreSetStatus): void {
  if (status === 'IN_STORAGE') return;
  if (status === 'ON_VEHICLE') {
    throw new UnprocessableEntityException({
      code: 'TYRE_DISPOSE_ON_VEHICLE',
      message: 'A tyre set on the vehicle cannot be disposed of.',
    });
  }
  throw new ConflictException({
    code: 'TYRE_SET_STATE_CHANGED',
    message: 'Only a stored tyre set can be disposed of.',
  });
}

export function assertConsentNotInFuture(
  consentDate: string,
  today: string,
): void {
  if (consentDate > today) {
    throw new UnprocessableEntityException({
      code: 'TYRE_DISPOSAL_CONSENT_DATE_FUTURE',
    });
  }
}

export type RevertRequest = {
  manager: boolean;
  userId: string | null;
  disposedByUserId: string | null;
  disposedAt: Date | null;
  now: Date;
};

export function mayRevert(request: RevertRequest): boolean {
  if (request.manager) return true;
  const { userId, disposedByUserId, disposedAt, now } = request;
  if (!userId || userId !== disposedByUserId || !disposedAt) return false;
  return now.getTime() - disposedAt.getTime() <= UNDO_WINDOW_MS;
}

export function assertMayRevert(request: RevertRequest): void {
  if (!mayRevert(request)) {
    throw new ForbiddenException({
      code: 'TYRE_DISPOSAL_REVERT_FORBIDDEN',
      message: 'Only the management can take this disposal back.',
    });
  }
}
