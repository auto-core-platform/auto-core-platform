import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from '@jest/globals';
import { FollowUpSubjectType } from '@prisma/client';
import {
  assertPlausibleFollowUpDay,
  FollowUpService,
} from './follow-up.service.js';

// 2026-12-09 12:00 UTC is the Vienna day 2026-12-09; the check never reads the real clock.
const NOW = new Date('2026-12-09T12:00:00.000Z');

describe('assertPlausibleFollowUpDay', () => {
  it.each(['2026-12-09', '2026-12-10', '2027-12-10'])('accepts %s', (day) => {
    expect(() => assertPlausibleFollowUpDay(day, NOW)).not.toThrow();
  });

  it.each(['2026-12-08', '2027-12-11', '2026-13-01', '2026-02-30'])(
    'rejects %s',
    (day) => {
      expect(() => assertPlausibleFollowUpDay(day, NOW)).toThrow(
        BadRequestException,
      );
    },
  );

  it('measures today on the Vienna day across the UTC midnight boundary', () => {
    const lateUtc = new Date('2026-12-09T23:30:00.000Z');
    expect(() =>
      assertPlausibleFollowUpDay('2026-12-10', lateUtc),
    ).not.toThrow();
    expect(() => assertPlausibleFollowUpDay('2026-12-09', lateUtc)).toThrow(
      BadRequestException,
    );
  });
});

describe('FollowUpService generic route (AUT-1929)', () => {
  it('refuses the estimate subject: it has its own permission-checked route', async () => {
    const service = new FollowUpService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.record({
        subject_type: FollowUpSubjectType.ESTIMATE_VERSION,
        subject_id: '00000000-0000-4000-8000-000000000001',
        outcome: 'REACHED',
      }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.history({
        subject_type: FollowUpSubjectType.ESTIMATE_VERSION,
        subject_id: '00000000-0000-4000-8000-000000000001',
      }),
    ).rejects.toThrow(BadRequestException);
  });
});
