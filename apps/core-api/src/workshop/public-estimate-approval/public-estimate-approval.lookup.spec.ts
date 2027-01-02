import { describe, expect, it, vi } from 'vitest';
import { PublicEstimateApprovalLookup } from './public-estimate-approval.lookup.js';

describe('PublicEstimateApprovalLookup', () => {
  it('only finds tokens of active tenants', async () => {
    const findFirst = vi.fn().mockResolvedValue(null);
    const lookup = new PublicEstimateApprovalLookup({
      workshopEstimateApprovalToken: { findFirst },
    } as never);

    await expect(lookup.findByTokenHash('hash')).resolves.toBeNull();

    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { token_sha256: 'hash', tenant: { is_active: true } },
      }),
    );
  });
});
