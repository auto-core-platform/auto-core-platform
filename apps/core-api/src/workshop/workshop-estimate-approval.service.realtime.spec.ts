import { WorkshopEstimateApprovalService } from './workshop-estimate-approval.service.js';

type Internals = {
  resolveScope: () => Promise<unknown>;
  expireIfPastValidity: () => Promise<void>;
  writeDecision: () => Promise<void>;
};

function build() {
  const estimateRealtime = {
    emitVersion: jest.fn().mockResolvedValue(undefined),
  };
  const estimates = { getVersion: jest.fn().mockResolvedValue({ id: 'v1' }) };
  const prisma = {
    $transaction: jest.fn(async (callback: (tx: unknown) => unknown) =>
      callback({}),
    ),
    user: { findFirst: jest.fn().mockResolvedValue({ id: 'user-1' }) },
  };
  const tenantContext = {
    getAuthenticatedUser: jest.fn().mockReturnValue({ userId: 'firebase-1' }),
    getTenantId: jest.fn().mockResolvedValue('tenant-1'),
  };
  const consumer = {
    processTenantBatch: jest.fn().mockResolvedValue(undefined),
  };
  const wakeUps = { isEnabled: jest.fn().mockReturnValue(false) };
  const service = new WorkshopEstimateApprovalService(
    prisma as never,
    tenantContext as never,
    {} as never,
    {} as never,
    consumer as never,
    wakeUps as never,
    {} as never,
    {} as never,
    estimates as never,
    estimateRealtime as never,
  );
  const internals = service as unknown as Internals;
  jest
    .spyOn(internals, 'resolveScope')
    .mockResolvedValue({ tenantId: 'tenant-1', siteId: 'site-1' });
  jest.spyOn(internals, 'expireIfPastValidity').mockResolvedValue(undefined);
  const writeDecision = jest
    .spyOn(internals, 'writeDecision')
    .mockResolvedValue(undefined);
  return { service, estimateRealtime, writeDecision };
}

describe('WorkshopEstimateApprovalService realtime (AUT-2530)', () => {
  it('emits one ESTIMATE event for the decided version after the decision is committed', async () => {
    const { service, estimateRealtime } = build();

    await service.recordAdvisorDecision('version-1', {
      approve: true,
    } as never);

    expect(estimateRealtime.emitVersion).toHaveBeenCalledWith(
      'tenant-1',
      'version-1',
    );
  });

  it('emits nothing when the decision is refused', async () => {
    const { service, estimateRealtime, writeDecision } = build();
    writeDecision.mockRejectedValue(new Error('refused'));

    await service
      .recordAdvisorDecision('version-1', { approve: true } as never)
      .catch(() => undefined);

    expect(estimateRealtime.emitVersion).not.toHaveBeenCalled();
  });
});
