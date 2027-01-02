import { describe, expect, it, jest } from '@jest/globals';
import { ConflictException } from '@nestjs/common';
import { WorkshopEstimateFollowUpCallService } from './workshop-estimate-follow-up-call.service.js';

const NOW = new Date('2026-12-14T10:00:00.000Z');

function setup(options: {
  state?: 'GRANTED' | 'UNKNOWN' | 'BLOCKED';
  requested?: boolean;
  status?: string;
  valid_until?: Date | null;
  createdAt?: Date;
  order?: object;
}) {
  const blockPhoneContact = jest
    .fn<(params: object) => Promise<void>>()
    .mockResolvedValue(undefined);
  const prisma = {
    workshopEstimateVersion: {
      findFirst: jest.fn<() => Promise<object | null>>().mockResolvedValue({
        status: options.status ?? 'SENT',
        valid_until: options.valid_until ?? null,
        createdAt: options.createdAt ?? new Date('2026-12-10T10:00:00.000Z'),
        estimate: {
          requested_by_customer: options.requested ?? true,
          workshop_order: options.order ?? { customer_id: 'c1' },
        },
      }),
    },
    tenantMember: {
      findFirst: jest
        .fn<() => Promise<object | null>>()
        .mockResolvedValue({ id: 'member-1' }),
    },
    $transaction: jest.fn(async (fn: (tx: object) => Promise<unknown>) =>
      fn({}),
    ),
  };
  const consent = {
    loadPhoneContactStateByCustomerIds: jest
      .fn<() => Promise<Map<string, string>>>()
      .mockResolvedValue(new Map([['c1', options.state ?? 'UNKNOWN']])),
    blockPhoneContact,
  };
  const service = new WorkshopEstimateFollowUpCallService(
    prisma as never,
    {
      getTenantId: async () => 't1',
      getAuthenticatedUser: () => ({ userId: 'uid-1' }),
    } as never,
    { getSiteId: async () => 's1' } as never,
    consent as never,
  );
  return { service, blockPhoneContact };
}

async function reasonOf(promise: Promise<void>): Promise<string | null> {
  try {
    await promise;
    return null;
  } catch (error) {
    expect(error).toBeInstanceOf(ConflictException);
    const body = (error as ConflictException).getResponse() as {
      code: string;
      reason: string;
    };
    expect(body.code).toBe('ESTIMATE_FOLLOW_UP_CALL_NOT_ALLOWED');
    return body.reason;
  }
}

describe('WorkshopEstimateFollowUpCallService (AUT-2539)', () => {
  it('allows the call for an unknown customer, a requested estimate inside the validity', async () => {
    const { service } = setup({
      valid_until: new Date('2026-12-20T00:00:00.000Z'),
    });
    await expect(service.assertCallAllowed('v1', NOW)).resolves.toBeUndefined();
  });

  it('never allows a blocked customer, also for a requested estimate', async () => {
    const { service } = setup({ state: 'BLOCKED' });
    expect(await reasonOf(service.assertCallAllowed('v1', NOW))).toBe(
      'CONTACT_BLOCKED',
    );
  });

  it('refuses an estimate the customer did not ask for', async () => {
    const { service } = setup({ requested: false, state: 'GRANTED' });
    expect(await reasonOf(service.assertCallAllowed('v1', NOW))).toBe(
      'NOT_REQUESTED',
    );
  });

  it('refuses after the validity and, without validity, after 30 days', async () => {
    const expired = setup({
      valid_until: new Date('2026-12-01T00:00:00.000Z'),
    });
    expect(await reasonOf(expired.service.assertCallAllowed('v1', NOW))).toBe(
      'WINDOW_PASSED',
    );
    const old = setup({ createdAt: new Date('2026-11-01T10:00:00.000Z') });
    expect(await reasonOf(old.service.assertCallAllowed('v1', NOW))).toBe(
      'WINDOW_PASSED',
    );
    const fresh = setup({ createdAt: new Date('2026-11-20T10:00:00.000Z') });
    await expect(
      fresh.service.assertCallAllowed('v1', NOW),
    ).resolves.toBeUndefined();
  });

  it('"Kunde will keine Anrufe" blocks the customer with the acting member', async () => {
    const { service, blockPhoneContact } = setup({});
    const result = await service.blockCustomerCalls('v1');
    expect(blockPhoneContact).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 't1',
        customerId: 'c1',
        actorMemberId: 'member-1',
        actorUserId: 'uid-1',
      }),
    );
    expect(result).toMatchObject({
      customer_id: 'c1',
      blocked_by_member_id: 'member-1',
    });
    expect(new Date(result.blocked_at).getTime()).not.toBeNaN();
  });

  it('checks and blocks the leasing company that got the estimate, not the driver (AUT-4588)', async () => {
    const { service, blockPhoneContact } = setup({
      order: {
        customer_id: 'driver',
        approver_kind: 'PAYER',
        customer: { id: 'driver' },
        bill_to_customer: { id: 'c1' },
      },
      state: 'BLOCKED',
    });

    expect(await reasonOf(service.assertCallAllowed('v1', NOW))).not.toBeNull();
    await service.blockCustomerCalls('v1');

    expect(blockPhoneContact).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: 'c1' }),
    );
  });
});
