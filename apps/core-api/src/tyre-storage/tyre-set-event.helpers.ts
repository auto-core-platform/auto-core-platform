import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { TyreSet, TyreSetEventType, TyreSetStatus } from '@prisma/client';
import { siteDayDate } from '../common/i18n/vienna-date-time.js';

export type TyreSetEventPatch = {
  status: TyreSetStatus;
  location_id: string | null;
  stored_since: Date | null;
};

export function assertEventAllowed(
  currentStatus: TyreSetStatus,
  eventType: TyreSetEventType,
): void {
  if (eventType === 'DISPOSAL_REVERTED') {
    if (currentStatus === 'DISPOSED') return;
    throw new ConflictException({
      code: 'TYRE_SET_STATE_CHANGED',
      message: 'Only a disposed tyre set can be taken back.',
    });
  }
  if (
    currentStatus === 'DISPOSED' &&
    eventType !== 'INSPECTED' &&
    eventType !== 'OWNER_CHANGED'
  ) {
    throw new ConflictException({
      code: 'TYRE_SET_STATE_CHANGED',
      message: 'Tyre set is disposed; no further storage events are allowed.',
    });
  }
  if (eventType === 'CHECK_IN' && currentStatus === 'IN_STORAGE') {
    throw new ConflictException({
      code: 'TYRE_SET_STATE_CHANGED',
      message: 'Tyre set is already checked in to storage.',
    });
  }
  if (eventType === 'CHECK_OUT' && currentStatus !== 'IN_STORAGE') {
    throw new ConflictException({
      code: 'TYRE_SET_STATE_CHANGED',
      message: 'Check-out is only allowed while the set is in storage.',
    });
  }
  if (eventType === 'MOVED' && currentStatus !== 'IN_STORAGE') {
    throw new UnprocessableEntityException({
      code: 'TYRE_MOVE_NOT_IN_STORAGE',
    });
  }
  if (eventType === 'IMPORT_BASELINE' && currentStatus !== 'NEW') {
    throw new ConflictException({
      code: 'TYRE_SET_STATE_CHANGED',
      message: 'Import baseline is only valid before other storage events.',
    });
  }
  if (eventType === 'DISPOSED' && currentStatus === 'DISPOSED') {
    throw new ConflictException({
      code: 'TYRE_SET_STATE_CHANGED',
      message: 'Tyre set is already disposed.',
    });
  }
}

const IMPORT_BASELINE_STATUSES = new Set<TyreSetStatus>([
  'IN_STORAGE',
  'RETURNED',
]);

export function importBaselineNote(status: TyreSetStatus): string {
  return `migrated:${status}`;
}

function statusFromImportBaseline(
  note: string | null | undefined,
): TyreSetStatus {
  const status = note?.startsWith('migrated:')
    ? note.slice('migrated:'.length)
    : '';
  if (IMPORT_BASELINE_STATUSES.has(status as TyreSetStatus)) {
    return status as TyreSetStatus;
  }
  throw new UnprocessableEntityException({
    code: 'TYRE_IMPORT_STATUS_MISSING',
  });
}

export function applyTyreSetEvent(
  set: Pick<TyreSet, 'status' | 'location_id' | 'stored_since'>,
  eventType: TyreSetEventType,
  toLocationId: string | null,
  occurredAt: Date,
  note?: string | null,
): TyreSetEventPatch {
  assertEventAllowed(set.status, eventType);

  switch (eventType) {
    case 'CHECK_IN':
      return {
        status: 'IN_STORAGE',
        location_id: toLocationId,
        stored_since: siteDayDate(occurredAt),
      };
    case 'CHECK_OUT':
      return {
        status: 'ON_VEHICLE',
        location_id: null,
        stored_since: set.stored_since,
      };
    case 'MOVED':
      if (!toLocationId) {
        throw new UnprocessableEntityException({
          code: 'TYRE_SET_LOCATION_REQUIRED',
        });
      }
      return {
        status: 'IN_STORAGE',
        location_id: toLocationId,
        stored_since: set.stored_since,
      };
    case 'DISPOSED':
      return {
        status: 'DISPOSED',
        location_id: null,
        stored_since: set.stored_since,
      };
    case 'DISPOSAL_REVERTED':
      return {
        status: 'IN_STORAGE',
        location_id: toLocationId,
        stored_since: set.stored_since,
      };
    case 'INSPECTED':
      return {
        status: set.status,
        location_id: set.location_id,
        stored_since: set.stored_since,
      };
    case 'OWNER_CHANGED':
      return {
        status: set.status,
        location_id: set.location_id,
        stored_since: set.stored_since,
      };
    case 'IMPORT_BASELINE':
      return {
        status: statusFromImportBaseline(note),
        location_id: toLocationId,
        stored_since: set.stored_since,
      };
    default:
      throw new UnprocessableEntityException({
        code: 'TYRE_EVENT_TYPE_UNSUPPORTED',
      });
  }
}

export function projectTyreSetStateFromEvents(
  events: Array<{
    event_type: TyreSetEventType;
    to_location_id: string | null;
    occurred_at: Date;
    note?: string | null;
  }>,
): TyreSetEventPatch {
  let status: TyreSetStatus = 'NEW';
  let location_id: string | null = null;
  let stored_since: Date | null = null;

  const ordered = [...events].sort(
    (a, b) => a.occurred_at.getTime() - b.occurred_at.getTime(),
  );

  for (const event of ordered) {
    const patch = applyTyreSetEvent(
      { status, location_id, stored_since },
      event.event_type,
      event.to_location_id,
      event.occurred_at,
      event.note,
    );
    status = patch.status;
    location_id = patch.location_id;
    stored_since = patch.stored_since;
  }

  return { status, location_id, stored_since };
}

export function assertSetMatchesEventLedger(
  set: Pick<TyreSet, 'status' | 'location_id' | 'stored_since'>,
  events: Array<{
    event_type: TyreSetEventType;
    to_location_id: string | null;
    occurred_at: Date;
    note?: string | null;
  }>,
): void {
  if (events.length === 0) {
    return;
  }
  const projected = projectTyreSetStateFromEvents(events);
  if (projected.status !== set.status) {
    throw new ConflictException('Tyre set status does not match event ledger.');
  }
  if (projected.location_id !== set.location_id) {
    throw new ConflictException(
      'Tyre set location does not match event ledger.',
    );
  }
}
