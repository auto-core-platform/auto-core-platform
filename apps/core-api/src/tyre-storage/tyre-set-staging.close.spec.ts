import { describe, expect, it, vi } from 'vitest';
import type { TyreSetEventType } from '@prisma/client';
import { closePreparationsOnPlacing } from './tyre-set-staging.close.js';

const AT = new Date('2030-03-05T08:00:00Z');

function close(eventType: TyreSetEventType) {
  const updateMany = vi.fn().mockResolvedValue({ count: 1 });
  return closePreparationsOnPlacing(
    { tyreSetPreparation: { updateMany } } as never,
    { tenantId: 't1', tyreSetId: 'set-1', eventType, userId: 'u1', at: AT },
  ).then(() => updateMany);
}

describe('closePreparationsOnPlacing (AUT-4198)', () => {
  it.each(['CHECK_IN', 'CHECK_OUT', 'MOVED', 'DISPOSED'] as const)(
    '%s closes the open marks of the set in the tenant',
    async (eventType) => {
      const updateMany = await close(eventType);

      expect(updateMany).toHaveBeenCalledWith({
        where: {
          tenant_id: 't1',
          tyre_set_id: 'set-1',
          unprepared_at: null,
        },
        data: { unprepared_at: AT, unprepared_by_user_id: 'u1' },
      });
    },
  );

  it('keeps the marks on an inspection', async () => {
    expect(await close('INSPECTED')).not.toHaveBeenCalled();
  });
});
