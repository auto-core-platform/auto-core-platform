import { describe, expect, it, vi } from 'vitest';
import { ScannerArticleReadService } from './scanner-article-read.service.js';

describe('ScannerArticleReadService.storageContents (AUT-2152)', () => {
  it('resolves a lower-case scanned storage code against the upper-case stored code', async () => {
    const storageLocation = {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue(null),
    };
    const service = new ScannerArticleReadService({
      storageLocation,
    } as never);

    await expect(
      service.storageContents(' a-01 ', {
        siteId: 'site-1',
        warehouseLocationId: null,
        receivingBinId: null,
      }),
    ).rejects.toThrow();

    expect(storageLocation.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ site_id: 'site-1', code: 'A-01' }),
      }),
    );
  });
});
