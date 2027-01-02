import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';

vi.doMock('./workshop-estimate-order-closed.js', () => ({
  assertOrderOpenForDecision: vi.fn(),
}));
vi.doMock('./workshop-estimate-send.transaction.js', () => ({
  commitSendVersionInTx: vi.fn(),
}));
vi.doMock('./workshop-estimate-decision.helpers.js', () => ({
  appendEstimateDecisionDomainEvent: vi.fn(),
  buildAdvisorApprovalData: vi.fn(() => ({})),
  resolveAdvisorDecidedAt: vi.fn(() => new Date('2026-10-12T08:00:00.000Z')),
}));

const { freezeAndApproveByPhoneInTx } =
  await import('./workshop-estimate-phone-approval.js');

describe('freezeAndApproveByPhoneInTx', () => {
  it('AUT-3886: opens declined work again, as the yes covers every task', async () => {
    const tx = {
      workshopEstimateVersion: {
        findFirst: vi.fn(async () => ({ id: 'v-2', status: 'DRAFT' })),
        findFirstOrThrow: vi.fn(async () => ({
          total_gross: new Prisma.Decimal('120.00'),
          snapshot: {
            lines: [{ task_id: 'brakes' }, { task_id: 'oil' }],
            totals: { total_gross: '120.00' },
          },
        })),
      },
      workshopOrder: { findFirst: vi.fn(async () => null) },
      workshopEstimateApproval: { create: vi.fn(async () => ({ id: 'a' })) },
    };
    const applyInTx = vi.fn(async () => undefined);
    const deps = {
      audit: { recordTenantMutation: vi.fn() },
      confirmations: { queueInTx: vi.fn(async () => null) },
      partialApprovals: { applyInTx },
    };

    await freezeAndApproveByPhoneInTx(
      tx as never,
      deps as never,
      { tenantId: 't', siteId: 's' },
      'advisor',
      {
        orderId: 'wo',
        expectedTotalGross: '120.00',
        amountGross: '120.00',
        customerName: 'Erika Beispiel',
        channel: 'PHONE',
      },
    );

    expect(applyInTx).toHaveBeenCalledWith(tx, {
      tenantId: 't',
      siteId: 's',
      orderId: 'wo',
      versionId: 'v-2',
      decidedAt: new Date('2026-10-12T08:00:00.000Z'),
      selection: {
        offeredTaskIds: ['brakes', 'oil'],
        declinedTaskIds: [],
        approvedGross: '120.00',
      },
      approved: true,
      actorUserId: 'advisor',
    });
  });
});
