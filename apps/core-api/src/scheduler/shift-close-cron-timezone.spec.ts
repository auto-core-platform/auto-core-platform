import { describe, expect, it } from 'vitest';
import 'reflect-metadata';
import { HrAttendanceSchedulerService } from '../hr/hr-attendance-scheduler.service.js';
import { MechanicSchedulerService } from '../mechanic/mechanic-scheduler.service.js';

// Metadata key written by @nestjs/schedule's @Cron decorator.
const SCHEDULE_CRON_OPTIONS = 'SCHEDULE_CRON_OPTIONS';

describe('shift-close @Cron time zone', () => {
  it.each([
    [
      'hr-shift-close',
      HrAttendanceSchedulerService.prototype.closeOrphanedShifts,
    ],
    [
      'mechanic-shift-close',
      MechanicSchedulerService.prototype.closeOrphanedLaborEntries,
    ],
  ])('%s runs hourly in Europe/Vienna', (name, handler) => {
    const options = Reflect.getMetadata(SCHEDULE_CRON_OPTIONS, handler) as {
      name?: string;
      cronTime?: string;
      timeZone?: string;
    };
    expect(options.name).toBe(name);
    expect(options.cronTime).toBe('0 * * * *');
    expect(options.timeZone).toBe('Europe/Vienna');
  });
});
