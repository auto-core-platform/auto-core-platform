import { BadRequestException, ConflictException } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { FollowUpSubjectType, WorkshopEstimateStatus } from '@prisma/client';
import {
  assertEstimateFollowUpAllowed,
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
  const entryRow = {
    id: 'entry-1',
    outcome: 'REACHED' as const,
    status: 'DONE' as const,
    note: null,
    follow_up_on: null,
    created_at: new Date('2026-12-15T10:00:00.000Z'),
    is_current: true,
    actor_member: null,
  };

  function build(versionExists: boolean) {
    const emitVersion =
      jest.fn<(tenantId: string, versionId: string) => Promise<void>>();
    emitVersion.mockResolvedValue(undefined);
    const tx = {
      workshopEstimateVersion: {
        findFirst: jest
          .fn<
            (args: unknown) => Promise<{ id: string; status: string } | null>
          >()
          .mockResolvedValue(
            versionExists ? { id: 'version-1', status: 'SENT' } : null,
          ),
      },
      followUpEntry: {
        updateMany: jest
          .fn<() => Promise<{ count: number }>>()
          .mockResolvedValue({ count: 0 }),
        create: jest
          .fn<() => Promise<typeof entryRow>>()
          .mockResolvedValue(entryRow),
      },
    };
    const prisma = {
      $transaction: async <T>(callback: (client: typeof tx) => Promise<T>) =>
        callback(tx),
    };
    const service = new FollowUpService(
      prisma as never,
      {
        getTenantId: async () => 'tenant-1',
        getAuthenticatedUser: () => null,
      } as never,
      { getSiteId: async () => 'site-1' } as never,
      { recordTenantMutation: async () => undefined } as never,
      { emitVersion } as never,
      { listAuthorizedSiteIds: async () => ['site-1', 'site-2'] } as never,
      {} as never,
    );
    return { service, emitVersion, tx };
  }

  it('emits an ESTIMATE event for the version after the entry is stored', async () => {
    const { service, emitVersion, tx } = build(true);

    const entry = await service.recordForEstimateVersion('version-1', {
      outcome: 'REACHED',
    } as never);

    expect(entry.id).toBe('entry-1');
    // An estimate version stays on the active site, not on every authorized one (AUT-3658).
    expect(tx.workshopEstimateVersion.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          estimate: { site_id: { in: ['site-1'] } },
        }),
      }),
    );
    expect(emitVersion).toHaveBeenCalledTimes(1);
    expect(emitVersion).toHaveBeenCalledWith('tenant-1', 'version-1');
  });

  it('emits nothing when the version is not in the active site', async () => {
    const { service, emitVersion } = build(false);

    await expect(
      service.recordForEstimateVersion('version-1', {
        outcome: 'REACHED',
      } as never),
    ).rejects.toThrow('Follow-up subject not found.');
    expect(emitVersion).not.toHaveBeenCalled();
  });
});

describe('FollowUpService sale scope (AUT-3658)', () => {
  const saleQuery = {
    subject_type: FollowUpSubjectType.GEWAEHRLEISTUNG_SALE,
    subject_id: '00000000-0000-4000-8000-000000000002',
  };

  function build(saleExists: boolean) {
    const findSale = jest
      .fn<(args: unknown) => Promise<{ id: string } | null>>()
      .mockResolvedValue(saleExists ? { id: saleQuery.subject_id } : null);
    const service = new FollowUpService(
      {
        vehicleSale: { findFirst: findSale },
        followUpEntry: { findMany: async () => [] },
      } as never,
      { getTenantId: async () => 'tenant-1' } as never,
      { getSiteId: async () => 'site-1' } as never,
      {} as never,
      {} as never,
      { listAuthorizedSiteIds: async () => ['site-1', 'site-2'] } as never,
      {} as never,
    );
    return { service, findSale };
  }

  it('looks the sale up on every authorized site of the tenant, not only the active one', async () => {
    const { service, findSale } = build(true);

    await expect(service.history(saleQuery)).resolves.toEqual({ data: [] });

    expect(findSale).toHaveBeenCalledWith({
      where: {
        id: saleQuery.subject_id,
        tenant_id: 'tenant-1',
        site_id: { in: ['site-1', 'site-2'] },
      },
      select: { id: true },
    });
  });

  it('answers not found for a sale outside the authorized sites', async () => {
    const { service } = build(false);

    await expect(service.history(saleQuery)).rejects.toThrow(
      'Follow-up subject not found.',
    );
  });
});

describe('assertEstimateFollowUpAllowed (AUT-2529)', () => {
  it.each([WorkshopEstimateStatus.SENT, WorkshopEstimateStatus.EXPIRED])(
    'allows %s',
    (status) => {
      expect(() => assertEstimateFollowUpAllowed(status)).not.toThrow();
    },
  );

  it.each([
    WorkshopEstimateStatus.DRAFT,
    WorkshopEstimateStatus.APPROVED,
    WorkshopEstimateStatus.DECLINED,
    WorkshopEstimateStatus.SUPERSEDED,
  ])('rejects %s with ESTIMATE_FOLLOW_UP_NOT_SENT', (status) => {
    expect.assertions(2);
    try {
      assertEstimateFollowUpAllowed(status);
    } catch (error) {
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'ESTIMATE_FOLLOW_UP_NOT_SENT',
      });
    }
  });
});
