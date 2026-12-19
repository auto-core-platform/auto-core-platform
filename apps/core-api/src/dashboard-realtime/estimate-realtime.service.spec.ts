import { describe, expect, it, jest } from '@jest/globals';
import { EstimateRealtimeService } from './estimate-realtime.service.js';

function setup(version: unknown) {
  const findFirst = jest.fn<(args: unknown) => Promise<unknown>>();
  findFirst.mockResolvedValue(version);
  const emitEntityUpdated = jest.fn();
  const service = new EstimateRealtimeService(
    { workshopEstimateVersion: { findFirst } } as never,
    { emitEntityUpdated } as never,
  );
  return { service, findFirst, emitEntityUpdated };
}

describe('EstimateRealtimeService (AUT-2530)', () => {
  it('emits ESTIMATE with the version id, the site of the estimate and the status, nothing else', async () => {
    const { service, findFirst, emitEntityUpdated } = setup({
      status: 'SENT',
      estimate: { site_id: 'site-a' },
    });

    await service.emitVersion('tenant-a', 'version-1', 'CREATED');

    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'version-1', tenant_id: 'tenant-a' },
      }),
    );
    expect(emitEntityUpdated).toHaveBeenCalledWith('tenant-a', {
      type: 'ESTIMATE',
      action: 'CREATED',
      entityId: 'version-1',
      siteId: 'site-a',
      status: 'SENT',
    });
  });

  it('defaults to UPDATED', async () => {
    const { service, emitEntityUpdated } = setup({
      status: 'APPROVED',
      estimate: { site_id: 'site-a' },
    });
    await service.emitVersion('tenant-a', 'version-1');
    expect(emitEntityUpdated).toHaveBeenCalledWith(
      'tenant-a',
      expect.objectContaining({ action: 'UPDATED', status: 'APPROVED' }),
    );
  });

  it('emits nothing when the version is not in the tenant', async () => {
    const { service, emitEntityUpdated } = setup(null);
    await service.emitVersion('tenant-a', 'version-1');
    expect(emitEntityUpdated).not.toHaveBeenCalled();
  });

  it('never fails the caller when the lookup or the emit throws', async () => {
    const { service, findFirst } = setup(null);
    findFirst.mockRejectedValue(new Error('db down'));
    await expect(service.emitVersion('tenant-a', 'v')).resolves.toBeUndefined();
  });
});
