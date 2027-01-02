import { describe, expect, it } from 'vitest';
import { OPERATION_TABLE } from './operation-table.js';
import { legacyAccess } from './permission-resolver.js';

function entryOf(handler: string) {
  const entry = OPERATION_TABLE[`HrController.${handler}`];
  if (entry?.kind !== 'protected') throw new Error(`${handler} not protected`);
  return entry;
}

describe('people leave-notices operation table (AUT-3086)', () => {
  it('allows every role including DEMO to listMyLeaveNotices', () => {
    const entry = entryOf('listMyLeaveNotices');
    expect(entry.permissions).toEqual(['hr.self.leave.read']);
    expect([...entry.legacy].sort()).toEqual([
      'ACCOUNTING',
      'ADMIN',
      'DEMO',
      'OWNER',
      'SALES',
      'TECH',
    ]);
  });

  it('excludes DEMO from markMyLeaveNoticeRead', () => {
    const entry = entryOf('markMyLeaveNoticeRead');
    expect(entry.permissions).toEqual(['hr.self.leave.read']);
    expect([...entry.legacy].sort()).toEqual([
      'ACCOUNTING',
      'ADMIN',
      'OWNER',
      'SALES',
      'TECH',
    ]);
  });

  it.each(['listManagerLeaveNotices', 'markManagerLeaveNoticeRead'] as const)(
    'keeps %s to OWNER and ADMIN',
    (handler) => {
      const entry = entryOf(handler);
      expect(entry.permissions).toEqual(['hr.leave.decide']);
      expect([...entry.legacy].sort()).toEqual(['ADMIN', 'OWNER']);
    },
  );

  it.each([
    ['OWNER', true],
    ['ADMIN', true],
    ['SALES', false],
    ['TECH', false],
    ['ACCOUNTING', false],
    ['DEMO', false],
  ] as const)('%s holds hr.leave.decide: %s', (role, held) => {
    expect(legacyAccess(role).permissions.has('hr.leave.decide')).toBe(held);
  });
});

describe('people attendance month report (AUT-3018)', () => {
  const REPORT_READS = [
    'attendanceCalendarDays',
    'getAttendance',
    'attendanceDayTotals',
    'attendanceReportContext',
  ];
  const ADMIN_ONLY = [
    'attendanceSummary',
    'employeeClock',
    'punchEmployee',
    'createShift',
    'createBreak',
    'cancelAttendance',
    'correctAttendance',
    'confirmAttendanceReview',
    'pendingAttendanceRequests',
    'approveAttendanceRequest',
    'rejectAttendanceRequest',
  ];

  it.each([
    ['OWNER', true, true],
    ['ADMIN', true, true],
    ['ACCOUNTING', true, false],
    ['SALES', false, false],
    ['TECH', false, false],
    ['DEMO', false, false],
  ] as const)(
    '%s reads the month report: %s, the other attendance routes: %s',
    (role, report, admin) => {
      const { permissions } = legacyAccess(role);
      const allowed = (handler: string) =>
        entryOf(handler).permissions.every((id) => permissions.has(id));
      expect(REPORT_READS.map(allowed)).toEqual(REPORT_READS.map(() => report));
      expect(ADMIN_ONLY.map(allowed)).toEqual(ADMIN_ONLY.map(() => admin));
    },
  );
});
