import { describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { DunningNoticeStatusService } from './notice/dunning-notice-status.service.js';
import { DunningNoticePdfService } from './notice/pdf/dunning-notice-pdf.service.js';

function makeMemberScopeMocks(siteIds: string[], legalEntityIds: string[]) {
  return {
    tenantMember: {
      findFirst: vi.fn().mockResolvedValue({ user_id: 'user-1' }),
    },
    siteMembership: {
      findMany: vi.fn().mockResolvedValue(
        siteIds.map((site_id, idx) => ({
          site_id,
          site: { legal_entity_id: legalEntityIds[idx] ?? legalEntityIds[0] },
        })),
      ),
    },
  };
}

describe('Dunning site & legal-entity isolation (S6)', () => {
  const tenantContext = {
    getTenantId: vi.fn().mockResolvedValue('tenant-1'),
    getAuthenticatedUser: vi.fn().mockReturnValue({
      userId: 'firebase-1',
      tenantId: 'tenant-1',
      role: 'ACCOUNTING',
    }),
  };

  it('DunningNoticeStatusService.history scopes by authorized legalEntityIds and siteIds', async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const prisma = {
      ...makeMemberScopeMocks(['site-a'], ['le-a']),
      dunningNotice: { findMany },
    };
    const service = new DunningNoticeStatusService(
      prisma as never,
      tenantContext as never,
      {} as never,
    );

    await service.history({ customerId: 'cust-1' });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          legal_entity_id: { in: ['le-a'] },
          customer_id: 'cust-1',
          positions: expect.objectContaining({
            every: { invoice: { site_id: { in: ['site-a'] } } },
          }),
        }),
      }),
    );
  });

  it('DunningNoticeStatusService.change returns 404 when notice is outside authorized scope', async () => {
    const tx = {
      ...makeMemberScopeMocks(['site-a'], ['le-a']),
      $queryRaw: vi.fn().mockResolvedValue([{ id: 'fs-1' }]),
      dunningNotice: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    const prisma = {
      ...tx,
      $executeRaw: vi.fn().mockResolvedValue(1),
      $transaction: vi.fn((fn: (client: typeof tx) => unknown) => fn(tx)),
    };
    const service = new DunningNoticeStatusService(
      prisma as never,
      tenantContext as never,
      {} as never,
    );

    await expect(
      service.markSent('notice-other-site', 'EMAIL' as never),
    ).rejects.toThrow(NotFoundException);
    expect(tx.dunningNotice.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'notice-other-site',
          tenant_id: 'tenant-1',
          legal_entity_id: { in: ['le-a'] },
          positions: { every: { invoice: { site_id: { in: ['site-a'] } } } },
        }),
      }),
    );
  });

  it('DunningNoticePdfService.requestGeneration and download scope by authorized sites and reject foreign notices', async () => {
    const findFirst = vi.fn().mockResolvedValue(null);
    const prisma = {
      ...makeMemberScopeMocks(['site-a'], ['le-a']),
      dunningNotice: { findFirst },
    };
    const service = new DunningNoticePdfService(
      prisma as never,
      tenantContext as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.requestGeneration('notice-other-site', {
        targetBaseUrl: 'https://worker.example.com',
      }),
    ).rejects.toThrow(NotFoundException);
    await expect(service.download('notice-other-site')).rejects.toThrow(
      NotFoundException,
    );
    expect(findFirst).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'notice-other-site',
          tenant_id: 'tenant-1',
          legal_entity_id: { in: ['le-a'] },
          positions: { every: { invoice: { site_id: { in: ['site-a'] } } } },
        }),
      }),
    );
  });

  it('DunningNoticePdfService.generateNow (worker) does NOT require user site membership', async () => {
    const tenantMemberFindFirst = vi.fn();
    const noticeFindFirst = vi.fn().mockResolvedValue({
      id: 'notice-1',
      notice_number: 'M-1',
      snapshot: null,
      pdf_archive_sha256: 'already-archived',
      pdf_archive_bucket: 'b',
      pdf_archive_key: 'k',
      pdf_archive_generation: '1',
      pdf_generated_at: new Date(),
    });
    const prisma = {
      tenantMember: { findFirst: tenantMemberFindFirst },
      tenant: { findFirst: vi.fn().mockResolvedValue({ id: 'tenant-1' }) },
      financeSettings: {
        findFirst: vi.fn().mockResolvedValue({ dunning_enabled: true }),
      },
      dunningNotice: { findFirst: noticeFindFirst },
    };
    const workerTenantContext = {
      getTenantId: vi.fn().mockResolvedValue('tenant-1'),
      getAuthenticatedUser: vi.fn().mockReturnValue(undefined),
    };
    const service = new DunningNoticePdfService(
      prisma as never,
      workerTenantContext as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(service.generateNow('notice-1')).resolves.toMatchObject({
      noticeId: 'notice-1',
    });
    expect(tenantMemberFindFirst).not.toHaveBeenCalled();
  });
});
