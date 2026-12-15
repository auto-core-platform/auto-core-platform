import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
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

describe('FollowUpService.recordForEstimateVersion realtime (AUT-2530)', () => {
  function build() {
    const estimateRealtime = {
      emitVersion: jest.fn<(tenantId: string, versionId: string) => Promise<void>>().mockResolvedValue(undefined),
    };
    const tenantContext = {
      getTenantId: jest.fn<() => Promise<string>>().mockResolvedValue('tenant-1'),
    };
    const service = new FollowUpService(
      {} as never,
      tenantContext as never,
      {} as never,
      {} as never,
      estimateRealtime as never,
    );
    const recordFor = jest.fn<() => Promise<unknown>>();
    Object.assign(service, { recordFor });
    return { service, estimateRealtime, recordFor };
  }

  it('emits an ESTIMATE event for the version after the entry is stored', async () => {
    const { service, estimateRealtime, recordFor } = build();
    recordFor.mockResolvedValue({ id: 'entry-1' });

    await service.recordForEstimateVersion('version-1', {
      outcome: 'REACHED',
    } as never);

    expect(estimateRealtime.emitVersion).toHaveBeenCalledWith(
      'tenant-1',
      'version-1',
    );
  });

  it('emits nothing when the follow-up is refused', async () => {
    const { service, estimateRealtime, recordFor } = build();
    recordFor.mockRejectedValue(new Error('refused'));

    await expect(
      service.recordForEstimateVersion('version-1', {} as never),
    ).rejects.toThrow('refused');
    expect(estimateRealtime.emitVersion).not.toHaveBeenCalled();
  });
});
