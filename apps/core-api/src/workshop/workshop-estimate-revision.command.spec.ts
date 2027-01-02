import { describe, expect, it, vi } from 'vitest';
import { createEstimateRevisionInTx } from './workshop-estimate-revision.command.js';

describe('createEstimateRevisionInTx', () => {
  it('demotes the older versions before it creates the newest one (is_latest marker)', async () => {
    const calls: string[] = [];
    const tx = {
      workshopOrder: {
        findFirst: vi
          .fn()
          .mockResolvedValue({ id: 'order-1', status: 'INTAKE' }),
      },
      workshopEstimate: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'estimate-1',
          versions: [{ version: 1, status: 'APPROVED' }],
        }),
      },
      workshopEstimateVersion: {
        updateMany: vi.fn(async () => {
          calls.push('demote');
          return { count: 1 };
        }),
        create: vi.fn(async () => {
          calls.push('create');
          return { id: 'version-2' };
        }),
      },
    };

    const id = await createEstimateRevisionInTx(
      tx as never,
      { tenantId: 'tenant-1', siteId: 'site-1' },
      'order-1',
    );

    expect(id).toBe('version-2');
    expect(calls).toEqual(['demote', 'create']);
    expect(tx.workshopEstimateVersion.updateMany).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        estimate_id: 'estimate-1',
        is_latest: true,
      },
      data: { is_latest: false },
    });
  });
});
