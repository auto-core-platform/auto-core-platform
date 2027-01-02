import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AttendanceEventSource, AttendanceEventType } from '@prisma/client';
import {
  loadAttendanceChanges,
  loadOwnChangedRows,
} from './hr-attendance-change.js';

const at = (hour: number) => new Date(Date.UTC(2026, 0, 5, hour));

function row(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    tenant_id: 'tenant-1',
    employee_id: 'emp-1',
    type: AttendanceEventType.CLOCK_OUT,
    source: AttendanceEventSource.SELF,
    occurred_at: at(16),
    note: null,
    createdAt: at(17),
    corrects_event_id: null,
    voids_original: false,
    review_confirmed_at: null,
    review_confirmed_by_user_id: null,
    corrections: [],
    ...overrides,
  };
}

describe('attendance changes (AUT-3008)', () => {
  const prisma = {
    attendanceEvent: { findMany: vi.fn() },
    auditLog: { findMany: vi.fn() },
    tenantMember: { findMany: vi.fn() },
  };
  const load = (rows: ReturnType<typeof row>[]) =>
    loadAttendanceChanges(prisma as never, 'tenant-1', rows);
  const log = (entity_id: string, source: string) => ({
    entity_id,
    source,
    actor_user_id: 'user-1',
  });

  beforeEach(() => {
    vi.resetAllMocks();
    prisma.attendanceEvent.findMany.mockResolvedValue([
      row('old', { occurred_at: at(22) }),
    ]);
    prisma.auditLog.findMany.mockResolvedValue([]);
    prisma.tenantMember.findMany.mockResolvedValue([
      {
        user: {
          id: 'user-1',
          firebaseUid: null,
          email: 'boss@example.test',
          firstName: 'Anna',
          lastName: 'Berger',
          employees: [],
        },
      },
    ]);
  });

  it('WHEN a punch was corrected THEN person, time, old value and reason come with it, all scoped to the tenant', async () => {
    prisma.auditLog.findMany.mockResolvedValue([
      log('old', 'ATTENDANCE_CORRECT'),
    ]);
    const changes = await load([
      row('new', {
        source: AttendanceEventSource.CORRECTION,
        corrects_event_id: 'old',
        note: 'vergessen',
      }),
    ]);
    expect(changes.get('new')).toEqual({
      kind: 'CHANGED',
      byName: 'Anna Berger',
      at: at(17),
      previousAt: at(22),
      previousType: AttendanceEventType.CLOCK_OUT,
      reason: 'vergessen',
    });
    for (const mock of [
      prisma.attendanceEvent.findMany,
      prisma.auditLog.findMany,
      prisma.tenantMember.findMany,
    ]) {
      expect(mock.mock.calls[0][0].where.tenant_id).toBe('tenant-1');
    }
  });

  it('WHEN a punch was cancelled or replaced THEN the original names who and when', async () => {
    prisma.auditLog.findMany.mockResolvedValue([
      log('gone', 'ATTENDANCE_CANCEL'),
      log('replaced', 'ATTENDANCE_CORRECT'),
    ]);
    const marker = { voids_original: true, note: 'doppelt', createdAt: at(18) };
    const changes = await load([
      row('gone', { corrections: [marker] }),
      row('replaced', {
        corrections: [marker, { ...marker, voids_original: false }],
      }),
    ]);
    expect(changes.get('gone')).toMatchObject({
      kind: 'CANCELLED',
      byName: 'Anna Berger',
      at: at(18),
      reason: 'doppelt',
    });
    expect(changes.get('replaced')).toMatchObject({ kind: 'CHANGED' });
  });

  it('WHEN a punch was entered by a manager without an audit entry THEN it shows without a name', async () => {
    const changes = await load([
      row('manual', {
        source: AttendanceEventSource.MANAGER,
        note: 'Nachtrag',
      }),
    ]);
    expect(changes.get('manual')).toMatchObject({
      kind: 'ADDED',
      byName: null,
      reason: 'Nachtrag',
    });
  });

  it('AUT-3006: a break added by a manager names who added it', async () => {
    prisma.auditLog.findMany.mockResolvedValue([
      log('pause', 'ATTENDANCE_BREAK_CREATE'),
    ]);
    const changes = await load([
      row('pause', { source: AttendanceEventSource.MANAGER }),
    ]);
    expect(changes.get('pause')).toMatchObject({
      kind: 'ADDED',
      byName: 'Anna Berger',
    });
  });

  it('WHEN a punch was booked from an approved correction request THEN it names the approving admin (AUT-3022)', async () => {
    prisma.auditLog.findMany.mockResolvedValue([
      log('requested', 'ATTENDANCE_REQUEST_APPROVED'),
    ]);
    const changes = await load([
      row('requested', { source: AttendanceEventSource.MANAGER }),
    ]);
    expect(changes.get('requested')).toMatchObject({
      kind: 'ADDED',
      byName: 'Anna Berger',
    });
    expect(prisma.auditLog.findMany.mock.calls[0][0].where.source.in).toContain(
      'ATTENDANCE_REQUEST_APPROVED',
    );
  });

  it('WHEN nothing was changed THEN no query runs', async () => {
    await expect(load([row('a'), row('b')])).resolves.toEqual(new Map());
    expect(prisma.attendanceEvent.findMany).not.toHaveBeenCalled();
    expect(prisma.auditLog.findMany).not.toHaveBeenCalled();
  });

  it('loads own changed punches of the last 31 days for one employee of the tenant', async () => {
    prisma.attendanceEvent.findMany.mockResolvedValue([]);
    const now = at(12);
    await loadOwnChangedRows(prisma as never, 'tenant-1', 'emp-1', now);
    const { where } = prisma.attendanceEvent.findMany.mock.calls[0][0];
    expect(where).toMatchObject({
      tenant_id: 'tenant-1',
      employee_id: 'emp-1',
    });
    expect(where.OR[0].createdAt.gte).toEqual(
      new Date(now.getTime() - 31 * 24 * 3_600_000),
    );
  });
});
