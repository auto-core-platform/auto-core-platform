import { describe, expect, it } from 'vitest';
import { CORE_API_CRON_JOB_NAMES } from './core-api-cron-job-names.js';
import {
  CORE_API_CRON_SCHEDULER_PENDING_ON_QA,
  CORE_API_CRON_SCHEDULER_SCHEDULES,
  CORE_API_CRON_SCHEDULER_TIME_ZONE,
  findCronSchedulerDrift,
} from './core-api-cron-scheduler-jobs.js';

describe('Cloud Scheduler drift guard (AUT-903)', () => {
  it('has a schedule for every registry job and none extra', () => {
    expect(
      findCronSchedulerDrift(
        CORE_API_CRON_JOB_NAMES,
        CORE_API_CRON_SCHEDULER_SCHEDULES,
      ),
    ).toEqual({ missing: [], unknown: [] });
  });

  it.each([
    [
      'passes on a matching fixture',
      ['a-job', 'b-job'],
      { 'a-job': '0 * * * *', 'b-job': '*/20 * * * *' },
      { missing: [], unknown: [] },
    ],
    [
      'accepts null for a registry job that is deliberately not scheduled',
      ['a-job', 'b-job'],
      { 'a-job': '0 * * * *', 'b-job': null },
      { missing: [], unknown: [] },
    ],
    [
      'fails on a fixture with an unmatched registry job',
      ['a-job', 'new-job'],
      { 'a-job': '0 * * * *' },
      { missing: ['new-job'], unknown: [] },
    ],
    [
      'flags a schedule whose registry job was removed',
      ['a-job'],
      { 'a-job': '0 * * * *', 'old-job': '0 * * * *' },
      { missing: [], unknown: ['old-job'] },
    ],
  ])('%s', (_title, names, schedules, expected) => {
    expect(findCronSchedulerDrift(names, schedules)).toEqual(expected);
  });

  it('has 19 live QA Scheduler jobs; the pending ones are registry jobs', () => {
    expect(
      CORE_API_CRON_SCHEDULER_PENDING_ON_QA.every((name) =>
        CORE_API_CRON_JOB_NAMES.includes(name),
      ),
    ).toBe(true);
    expect(
      CORE_API_CRON_JOB_NAMES.length -
        CORE_API_CRON_SCHEDULER_PENDING_ON_QA.length,
    ).toBe(19);
  });

  it('uses five-field cron expressions', () => {
    for (const expr of Object.values(CORE_API_CRON_SCHEDULER_SCHEDULES)) {
      if (expr === null) continue;
      expect(expr.split(' ')).toHaveLength(5);
    }
  });

  it('schedules in Europe/Vienna', () => {
    expect(CORE_API_CRON_SCHEDULER_TIME_ZONE).toBe('Europe/Vienna');
  });
});
