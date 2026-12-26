import { AuditService } from '../audit/audit.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { CatalogItemLifecycleService } from './catalog-item-lifecycle.service.js';

describe('CatalogItemLifecycleService.remove (AUT-3143)', () => {
  const serviceFailingWith = (error: unknown) =>
    new CatalogItemLifecycleService(
      {
        $transaction: jest.fn().mockRejectedValue(error),
      } as unknown as PrismaService,
      {
        getTenantId: jest.fn().mockResolvedValue('tenant-1'),
      } as unknown as TenantContextService,
      {} as AuditService,
    );

  it('WHEN a reference is written during the delete THEN it answers CATALOG_ITEM_IN_USE', async () => {
    await expect(
      serviceFailingWith({ code: 'P2003' }).remove('item-1'),
    ).rejects.toMatchObject({
      response: { code: 'CATALOG_ITEM_IN_USE' },
    });
  });

  it('WHEN the delete fails otherwise THEN the error is passed on', async () => {
    const error = new Error('offline');
    await expect(serviceFailingWith(error).remove('item-1')).rejects.toBe(error);
  });
});
