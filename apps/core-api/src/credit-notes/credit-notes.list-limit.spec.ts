import { describe, expect, it, vi } from 'vitest';
import { CreditNotesService } from './credit-notes.service.js';

function build() {
  const findMany = vi.fn().mockResolvedValue([]);
  const count = vi.fn().mockResolvedValue(250);
  const prisma = {
    creditNote: { findMany, count },
    user: { findUnique: vi.fn().mockResolvedValue({ id: 'user-1' }) },
    tenantMember: { findFirst: vi.fn().mockResolvedValue({ id: 'm-1' }) },
    siteMembership: { findFirst: vi.fn().mockResolvedValue({ id: 'sm-1' }) },
    $transaction: vi.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
  };
  const tenantContext = {
    getTenantId: vi.fn().mockResolvedValue('tenant-1'),
    getAuthenticatedUser: () => ({ userId: 'fb-1', role: 'OWNER' }),
  };
  const siteContext = { getSiteId: vi.fn().mockResolvedValue('site-1') };
  const service = new CreditNotesService(
    prisma as never,
    tenantContext as never,
    siteContext as never,
    {} as never,
    {} as never,
    {} as never,
  );
  vi.spyOn(service, 'serializeListRows').mockResolvedValue([] as never);
  return { service, findMany };
}

describe('CreditNotesService.list limit cap (AUT-1372)', () => {
  it('caps limit above 100 to take 100 and meta.pageSize 100', async () => {
    const { service, findMany } = build();
    const result = await service.list({ limit: '1000000', page: '2' });
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 100, skip: 100 }),
    );
    expect(result.meta).toEqual({
      total: 250,
      page: 2,
      pageSize: 100,
      pageCount: 3,
    });
  });

  it('keeps limit <= 100 and the default 50 unchanged', async () => {
    const { service, findMany } = build();
    await service.list({ limit: '100' });
    expect(findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ take: 100 }),
    );
    const result = await service.list({});
    expect(findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ take: 50 }),
    );
    expect(result.meta.pageSize).toBe(50);
    expect(result.meta.pageCount).toBe(5);
  });
});
