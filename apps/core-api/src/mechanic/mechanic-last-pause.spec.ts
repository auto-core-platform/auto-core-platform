import { describe, expect, it } from 'vitest';
import { LaborPauseReason, WorkshopTaskStatus } from '@prisma/client';
import { toLastPause } from './mechanic-last-pause.js';

const entry = (
  employeeId: string,
  endedAt: string | null,
  reason: LaborPauseReason | null = LaborPauseReason.OTHER,
  note: string | null = null,
) => ({
  workshop_task_id: 'task-1',
  employee_id: employeeId,
  ended_at: endedAt ? new Date(endedAt) : null,
  pause_reason: reason,
  pause_note: note,
  employee: { name: `Name ${employeeId}` },
});

describe('toLastPause (AUT-3200)', () => {
  const PAUSED = WorkshopTaskStatus.PAUSED;

  it('takes the newest closed entry and names the colleague', () => {
    const result = toLastPause(
      PAUSED,
      [
        entry('me', '2026-05-01T07:00:00.000Z'),
        entry('lukas', '2026-05-02T07:00:00.000Z', 'OTHER', 'rechts fehlt'),
      ],
      'me',
    );
    expect(result).toEqual({
      reason: 'OTHER',
      note: 'rechts fehlt',
      pausedAt: '2026-05-02T07:00:00.000Z',
      predecessorName: 'Name lukas',
    });
  });

  it('keeps a handover without a reason, but not an own entry without one', () => {
    const at = '2026-05-01T07:00:00.000Z';
    expect(toLastPause(PAUSED, [entry('lukas', at, null)], 'me')).toMatchObject(
      { reason: null, predecessorName: 'Name lukas' },
    );
    expect(toLastPause(PAUSED, [entry('me', at, null)], 'me')).toBeNull();
  });

  it('is empty without entries, while somebody is clocked in, or for a task not started or done', () => {
    const closed = entry('me', '2026-05-01T07:00:00.000Z');
    expect(toLastPause(PAUSED, [], 'me')).toBeNull();
    expect(
      toLastPause(PAUSED, [closed, entry('lukas', null, null)], 'me'),
    ).toBeNull();
    for (const status of [
      WorkshopTaskStatus.NOT_STARTED,
      WorkshopTaskStatus.DONE,
    ]) {
      expect(toLastPause(status, [closed], 'me')).toBeNull();
    }
  });
});
