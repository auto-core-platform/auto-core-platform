import { jest } from '@jest/globals';
import { Prisma } from '@prisma/client';

jest.unstable_mockModule('./workshop-estimate-order-closed.js', () => ({
  assertOrderOpenForDecision: jest.fn(),
}));
jest.unstable_mockModule('./workshop-estimate-send.transaction.js', () => ({
  commitSendVersionInTx: jest.fn(),
}));
jest.unstable_mockModule('./workshop-estimate-decision.helpers.js', () => ({
  appendEstimateDecisionDomainEvent: jest.fn(),
  buildAdvisorApprovalData: jest.fn(() => ({})),
  resolveAdvisorDecidedAt: jest.fn(() => new Date('2026-10-12T08:00:00.000Z')),
}));

const { freezeAndApproveByPhoneInTx } =
  await import('./workshop-estimate-phone-approval.js');

describe('freezeAndApproveByPhoneInTx', () => {
  it('AUT-3886: opens declined work again, as the yes covers every task', async () => {
    const tx = {
      workshopEstimateVersion: {
        findFirst: jest.fn(async () => ({ id: 'v-2', status: 'DRAFT' })),
        findFirstOrThrow: jest.fn(async () => ({
          total_gross: new Prisma.Decimal('120.00'),
          snapshot: {
            lines: [{ task_id: 'brakes' }, { task_id: 'oil' }],
            totals: { total_gross: '120.00' },
          },
        })),
      },
      workshopOrder: { findFirst: jest.fn(async () => null) },
      workshopEstimateApproval: { create: jest.fn(async () => ({ id: 'a' })) },
    };
    const applyInTx = jest.fn(async () => undefined);
    const deps = {
      audit: { recordTenantMutation: jest.fn() },
      confirmations: { queueInTx: jest.fn(async () => null) },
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
