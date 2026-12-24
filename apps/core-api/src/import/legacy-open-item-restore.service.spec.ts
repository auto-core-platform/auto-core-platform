import { ConflictException } from '@nestjs/common';
import { LegacyOpenItemRestoreService } from './legacy-open-item-restore.service.js';

const state = {
  legalEntityId: 'entity-1',
  currentManifest: {},
  current: {
    run_id: 'run-2',
    as_of: '2026-10-02',
    count: 1,
    remaining_amount: '5.00',
  },
  previous: {
    run_id: 'run-1',
    as_of: '2026-10-01',
    count: 3,
    remaining_amount: '88.00',
  },
};

/** `$transaction` stands for the whole locked restore: it resolves once committed and rejects on a refusal. */
function build(transaction: jest.Mock) {
  const emitEntityUpdated = jest.fn();
  const prisma = {
    $transaction: transaction,
    user: { findUnique: jest.fn().mockResolvedValue({ id: 'user-1' }) },
    tenantMember: {
      findFirst: jest.fn().mockResolvedValue({ id: 'member-1' }),
    },
    legalEntity: {
      findFirst: jest.fn().mockResolvedValue({ name: 'Muster GmbH' }),
    },
  };
  const tenantContext = {
    getTenantId: jest.fn().mockResolvedValue('tenant-1'),
    getAuthenticatedUser: () => ({ userId: 'uid-1', role: 'ADMIN' }),
  };
  const service = new LegacyOpenItemRestoreService(
    tenantContext as never,
    prisma as never,
    { emitEntityUpdated } as never,
  );
  return { service, emitEntityUpdated };
}

describe('LegacyOpenItemRestoreService live reload', () => {
  it('sends exactly one snapshot event for the restored run after the commit', async () => {
    const { service, emitEntityUpdated } = build(
      jest.fn().mockResolvedValue(state),
    );
    await service.restore('job-2', 'run-1');
    expect(emitEntityUpdated.mock.calls).toEqual([
      [
        'tenant-1',
        {
          type: 'LEGACY_OPEN_ITEM_SNAPSHOT',
          action: 'UPDATED',
          entityId: 'run-1',
          asOf: '2026-10-01',
        },
      ],
    ]);
  });

  it('sends nothing when the restore is refused', async () => {
    const { service, emitEntityUpdated } = build(
      jest.fn().mockRejectedValue(new ConflictException()),
    );
    await expect(service.restore('job-2', 'run-1')).rejects.toThrow(
      ConflictException,
    );
    expect(emitEntityUpdated).not.toHaveBeenCalled();
  });
});
