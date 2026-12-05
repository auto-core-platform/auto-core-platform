import { CORE_API_CRON_JOB_NAMES } from './core-api-cron-job-names.js';
import {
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

  it('passes on a matching fixture', () => {
    expect(
      findCronSchedulerDrift(['a-job', 'b-job'], {
        'a-job': '0 * * * *',
        'b-job': '*/20 * * * *',
      }),
    ).toEqual({ missing: [], unknown: [] });
  });

  it('accepts null for a registry job that is deliberately not scheduled', () => {
    expect(
      findCronSchedulerDrift(['a-job', 'b-job'], {
        'a-job': '0 * * * *',
        'b-job': null,
      }),
    ).toEqual({ missing: [], unknown: [] });
  });

  it('fails on a fixture with an unmatched registry job', () => {
    expect(
      findCronSchedulerDrift(['a-job', 'new-job'], { 'a-job': '0 * * * *' }),
    ).toEqual({ missing: ['new-job'], unknown: [] });
  });

  it('flags a schedule whose registry job was removed', () => {
    expect(
      findCronSchedulerDrift(['a-job'], {
        'a-job': '0 * * * *',
        'old-job': '0 * * * *',
      }),
    ).toEqual({ missing: [], unknown: ['old-job'] });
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
