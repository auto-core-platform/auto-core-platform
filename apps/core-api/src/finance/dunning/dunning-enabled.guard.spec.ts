import { describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { DunningEnabledGuard } from './dunning-enabled.guard.js';

function guardWith(flag: boolean | null) {
  const findFirst = vi
    .fn()
    .mockResolvedValue(flag === null ? null : { dunning_enabled: flag });
  const guard = new DunningEnabledGuard(
    { financeSettings: { findFirst } } as never,
    { getTenantId: vi.fn().mockResolvedValue('tenant-1') } as never,
  );
  return { guard, findFirst };
}

describe('DunningEnabledGuard', () => {
  it('answers 404 when the flag is off', async () => {
    await expect(guardWith(false).guard.canActivate()).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('answers 404 when the tenant has no finance settings yet', async () => {
    await expect(guardWith(null).guard.canActivate()).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('passes when the flag is on and reads only the own tenant', async () => {
    const { guard, findFirst } = guardWith(true);
    await expect(guard.canActivate()).resolves.toBe(true);
    expect(findFirst).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1' },
      select: { dunning_enabled: true },
    });
  });
});
