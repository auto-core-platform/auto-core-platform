import { describe, expect, it, vi } from 'vitest';
import { ConflictException } from '@nestjs/common';
import { settleOtherSetAssignment } from './tyre-outbound-checkout-guard.js';

describe('settleOtherSetAssignment (AUT-4162)', () => {
  const now = new Date();
  const input = {
    tenantId: 't1',
    siteId: 's1',
    workshopOrderId: 'order-1',
    tyreSetId: 'set-b',
    userId: 'user-1',
    now,
  };

  function tx(other: { id: string } | null) {
    return {
      tyreSetOutboundAssignment: {
        findFirst: vi.fn().mockResolvedValue(other),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };
  }

  it('passes when no other stored set is assigned', async () => {
    const mock = tx(null);
    await settleOtherSetAssignment(mock as never, {
      ...input,
      confirmed: false,
    });
    expect(mock.tyreSetOutboundAssignment.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 't1',
          site_id: 's1',
          tyre_set_id: { not: 'set-b' },
          tyre_set: { status: 'IN_STORAGE' },
        }),
      }),
    );
    expect(mock.tyreSetOutboundAssignment.updateMany).not.toHaveBeenCalled();
  });

  it('refuses an unconfirmed check-out of another set without writing', async () => {
    const mock = tx({ id: 'a1' });
    await expect(
      settleOtherSetAssignment(mock as never, { ...input, confirmed: false }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(mock.tyreSetOutboundAssignment.updateMany).not.toHaveBeenCalled();
  });

  it('releases the assignment on a confirmed check-out', async () => {
    const mock = tx({ id: 'a1' });
    await settleOtherSetAssignment(mock as never, {
      ...input,
      confirmed: true,
    });
    expect(mock.tyreSetOutboundAssignment.updateMany).toHaveBeenCalledWith({
      where: { id: 'a1', tenant_id: 't1', released_at: null },
      data: { released_at: now, released_by_user_id: 'user-1' },
    });
  });
});
