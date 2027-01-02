import { describe, expect, it, vi } from 'vitest';
import { buildPrivacyStaleWhere } from './customer-privacy-stale-filter.js';

function reader(versions: { template_id: string; version_number: number }[]) {
  const findMany = vi.fn().mockResolvedValue(versions);
  return {
    findMany,
    db: { privacyDeclarationTemplateVersion: { findMany } },
  };
}

describe('buildPrivacyStaleWhere', () => {
  it('matches no customer while no version requires a new signature', async () => {
    const { db } = reader([]);

    await expect(buildPrivacyStaleWhere(db, 'tenant-1')).resolves.toEqual({
      id: { in: [] },
    });
  });

  it('asks for the newest resign version per template and excludes customers who already hold it', async () => {
    const { db, findMany } = reader([
      { template_id: 'tpl-a', version_number: 2 },
      { template_id: 'tpl-a', version_number: 3 },
      { template_id: 'tpl-b', version_number: 2 },
    ]);

    const where = await buildPrivacyStaleWhere(db, 'tenant-1');

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          requires_resign: true,
          status: { in: ['PUBLISHED', 'RETIRED'] },
        },
      }),
    );
    expect(where).toEqual({
      OR: [
        {
          AND: [
            {
              privacy_notice_receipts: {
                some: {
                  template_version: {
                    template_id: 'tpl-a',
                    version_number: { lt: 3 },
                  },
                },
              },
            },
            {
              privacy_notice_receipts: {
                none: {
                  template_version: {
                    template_id: 'tpl-a',
                    version_number: { gte: 3 },
                  },
                },
              },
            },
          ],
        },
        expect.objectContaining({ AND: expect.any(Array) }),
      ],
    });
  });
});
