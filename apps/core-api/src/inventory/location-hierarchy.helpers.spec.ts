import { describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { LocationType } from '@prisma/client';
import { validateLocationHierarchy } from './location-hierarchy.helpers.js';

describe('validateLocationHierarchy', () => {
  const scope = { tenantId: 't1', siteId: 's1' };

  it('rejects a bin under a bin with LOCATION_PARENT_TYPE_INVALID', async () => {
    const prisma = {
      storageLocation: {
        findFirst: vi.fn().mockResolvedValue({ id: 'p1', type: 'bin', is_active: true }),
      },
    };
    await expect(
      validateLocationHierarchy(
        prisma as never,
        LocationType.bin,
        'p1',
        scope,
      ),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'LOCATION_PARENT_TYPE_INVALID',
      }) as unknown,
    });
    await expect(
      validateLocationHierarchy(prisma as never, LocationType.bin, 'p1', scope),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
