import { AttendanceEventSource, type AttendanceEvent } from '@prisma/client';
import {
  actorLabel,
  resolveAuditActors,
} from '../audit/audit-actor.resolver.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ATTENDANCE_CORRECTIONS_INCLUDE } from './hr-attendance-sequence.js';
import type { AttendanceChangeResponseDto } from './dto/hr-clock.dto.js';

/** How far back an employee sees changes of their own times (AUT-3008). */
const OWN_CHANGES_DAYS = 31;

type CorrectionMarker = {
  voids_original: boolean;
  note: string | null;
  createdAt: Date;
};

type ChangedRow = AttendanceEvent & { corrections?: CorrectionMarker[] };

type ChangeClient = Pick<
  PrismaService,
  'attendanceEvent' | 'auditLog' | 'tenantMember'
>;

type Change = Omit<AttendanceChangeResponseDto, 'byName'> & {
  /** Audit entry that names the person: entity id plus the sources that write it. */
  auditEntityId: string;
  auditSources: string[];
};

const ADDED_SOURCES = [
  'ATTENDANCE_MANAGER_PUNCH',
  'ATTENDANCE_SHIFT_CREATE',
  'ATTENDANCE_BREAK_CREATE',
  'ATTENDANCE_ON_LEAVE_DAY',
  'ATTENDANCE_REQUEST_APPROVED',
];

/** The original of a cancellation or correction: a marker row points at it. */
function describeVoided(row: ChangedRow, marker: CorrectionMarker): Change {
  const replaced = row.corrections?.some((c) => !c.voids_original) ?? false;
  return {
    kind: replaced ? 'CHANGED' : 'CANCELLED',
    at: marker.createdAt,
    previousAt: null,
    previousType: null,
    reason: marker.note,
    auditEntityId: row.id,
    auditSources: [replaced ? 'ATTENDANCE_CORRECT' : 'ATTENDANCE_CANCEL'],
  };
}

/** The replacement row of a correction; the old value is the row it points at. */
function describeReplacement(
  row: ChangedRow,
  correctedId: string,
  original: AttendanceEvent | undefined,
): Change {
  return {
    kind: 'CHANGED',
    at: row.createdAt,
    previousAt: original?.occurred_at ?? null,
    previousType: original?.type ?? null,
    reason: row.note,
    auditEntityId: correctedId,
    auditSources: ['ATTENDANCE_CORRECT'],
  };
}

function describeManagerEntry(row: ChangedRow): Change {
  return {
    kind: 'ADDED',
    at: row.createdAt,
    previousAt: null,
    previousType: null,
    reason: row.note,
    auditEntityId: row.id,
    auditSources: ADDED_SOURCES,
  };
}

/** What happened to this row by someone else's hand; null for untouched punches. */
function describeChange(
  row: ChangedRow,
  originals: ReadonlyMap<string, AttendanceEvent>,
): Change | null {
  const marker = row.corrections?.find((c) => c.voids_original);
  if (marker) return describeVoided(row, marker);
  if (row.source === AttendanceEventSource.MANAGER) {
    return describeManagerEntry(row);
  }
  const correctedId = row.corrects_event_id;
  if (row.source !== AttendanceEventSource.CORRECTION || !correctedId) {
    return null;
  }
  return describeReplacement(row, correctedId, originals.get(correctedId));
}

/**
 * Who changed which punch, when and from what (AUT-3008), keyed by event id. The person comes from the audit log,
 * the old value from the corrected row. Every query is limited to the tenant; rows without a change cost nothing.
 */
export async function loadAttendanceChanges(
  prisma: ChangeClient,
  tenantId: string,
  rows: readonly ChangedRow[],
): Promise<Map<string, AttendanceChangeResponseDto>> {
  const correctedIds = rows.flatMap((row) =>
    row.source === AttendanceEventSource.CORRECTION && row.corrects_event_id
      ? [row.corrects_event_id]
      : [],
  );
  const originalRows =
    correctedIds.length === 0
      ? []
      : await prisma.attendanceEvent.findMany({
          where: { tenant_id: tenantId, id: { in: correctedIds } },
        });
  const originals = new Map(originalRows.map((row) => [row.id, row]));

  const changes = rows.flatMap((row) => {
    const change = describeChange(row, originals);
    return change ? [{ id: row.id, change }] : [];
  });
  if (changes.length === 0) return new Map();

  const logs = await prisma.auditLog.findMany({
    where: {
      tenant_id: tenantId,
      entity_type: 'AttendanceEvent',
      entity_id: { in: changes.map((c) => c.change.auditEntityId) },
      source: { in: changes.flatMap((c) => c.change.auditSources) },
    },
    select: { entity_id: true, source: true, actor_user_id: true },
  });
  const actors = await resolveAuditActors(
    prisma,
    tenantId,
    logs.map((log) => log.actor_user_id),
  );

  return new Map(
    changes.map(({ id, change }) => {
      const { auditEntityId, auditSources, ...shown } = change;
      const actorId = logs.find(
        (log) =>
          log.entity_id === auditEntityId &&
          auditSources.includes(log.source ?? ''),
      )?.actor_user_id;
      return [id, { ...shown, byName: actorLabel(actors.get(actorId ?? '')) }];
    }),
  );
}

/**
 * The employee's own changed punches of the last days, newest first: corrections, cancellations and manual entries,
 * including days before today (a corrected 23:59 auto close is otherwise never shown to the employee).
 */
export function loadOwnChangedRows(
  prisma: ChangeClient,
  tenantId: string,
  employeeId: string,
  now: Date,
) {
  const since = new Date(now.getTime() - OWN_CHANGES_DAYS * 24 * 3_600_000);
  return prisma.attendanceEvent.findMany({
    where: {
      tenant_id: tenantId,
      employee_id: employeeId,
      voids_original: false,
      OR: [
        {
          source: {
            in: [
              AttendanceEventSource.CORRECTION,
              AttendanceEventSource.MANAGER,
            ],
          },
          createdAt: { gte: since },
          corrections: { none: { voids_original: true } },
        },
        {
          // Cancelled without a replacement; a corrected row is shown by its replacement.
          AND: [
            {
              corrections: {
                some: { voids_original: true, createdAt: { gte: since } },
              },
            },
            { corrections: { none: { voids_original: false } } },
          ],
        },
      ],
    },
    include: ATTENDANCE_CORRECTIONS_INCLUDE,
    orderBy: [{ occurred_at: 'desc' }, { createdAt: 'desc' }],
  });
}
