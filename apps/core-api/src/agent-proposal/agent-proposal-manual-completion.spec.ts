import { beforeEach, describe, expect, it } from 'vitest';
import {
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AgentPolicyTier, AgentProposalStatus } from '@prisma/client';
import {
  createAgentProposalSpecHarness,
  createMockProposal,
  proposalId,
  tenantId,
  userId,
} from './agent-proposal.spec.support.js';

const manual = (overrides: Record<string, unknown> = {}) =>
  createMockProposal({
    action_type: 'payment.refund_customer',
    tier: AgentPolicyTier.HUMAN_ONLY,
    payload_json: { customer_id: 'cu-1', amount_cents: 4500 },
    ...overrides,
  });

const done = (overrides: Record<string, unknown> = {}) =>
  manual({
    status: AgentProposalStatus.EXECUTED,
    decided_by: userId,
    decided_at: new Date(),
    ...overrides,
  });

describe('AgentProposalService manual completion', () => {
  let harness: ReturnType<typeof createAgentProposalSpecHarness>;

  beforeEach(() => {
    harness = createAgentProposalSpecHarness();
  });

  const as = (role: string) =>
    harness.mockTenantContext.getAuthenticatedUser.mockReturnValue({
      tenantId,
      role,
    });

  it('WHEN a pending HUMAN_ONLY proposal is marked done THEN it stores person and time and writes the audit entry', async () => {
    const { service, mockPrisma, mockAgentActionLog } = harness;
    mockPrisma.agentProposal.findFirst
      .mockResolvedValueOnce(manual())
      .mockResolvedValueOnce(done());
    mockPrisma.agentProposal.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.user.findMany.mockResolvedValue([
      {
        id: userId,
        email: 'sam@example.com',
        firstName: 'Sam',
        lastName: 'Supervisor',
      },
    ]);

    const result = await service.completeProposalManually(proposalId);

    expect(mockPrisma.agentProposal.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        id: proposalId,
        tenant_id: tenantId,
        tier: AgentPolicyTier.HUMAN_ONLY,
        status: AgentProposalStatus.PENDING,
      }),
      data: {
        status: AgentProposalStatus.EXECUTED,
        decided_by: userId,
        decided_at: expect.any(Date),
      },
    });
    expect(mockAgentActionLog.recordInTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        actorType: 'USER',
        onBehalfOfUserId: userId,
        actionType: 'payment.refund_customer',
        tier: 'HUMAN_ONLY',
        status: 'EXECUTED',
        resultSummary: { completedManuallyBy: userId },
      }),
      mockPrisma,
    );
    expect(result.status).toBe(AgentProposalStatus.EXECUTED);
    expect(result.decided_by_name).toBe('Sam Supervisor');
    expect(result.decided_at).not.toBeNull();
  });

  it('WHEN it is already done THEN it is returned unchanged without a second audit entry', async () => {
    const { service, mockPrisma, mockAgentActionLog } = harness;
    mockPrisma.agentProposal.findFirst.mockResolvedValue(done());

    const result = await service.completeProposalManually(proposalId);

    expect(result.status).toBe(AgentProposalStatus.EXECUTED);
    expect(mockPrisma.agentProposal.updateMany).not.toHaveBeenCalled();
    expect(mockAgentActionLog.recordInTransaction).not.toHaveBeenCalled();
  });

  it('WHEN the tier is not HUMAN_ONLY THEN 422 and nothing changes', async () => {
    const { service, mockPrisma } = harness;
    mockPrisma.agentProposal.findFirst.mockResolvedValue(createMockProposal());

    await expect(service.completeProposalManually(proposalId)).rejects.toThrow(
      UnprocessableEntityException,
    );
    expect(mockPrisma.agentProposal.updateMany).not.toHaveBeenCalled();
  });

  it('WHEN the proposal is rejected THEN 409', async () => {
    const { service, mockPrisma } = harness;
    mockPrisma.agentProposal.findFirst.mockResolvedValue(
      manual({ status: AgentProposalStatus.REJECTED }),
    );

    await expect(service.completeProposalManually(proposalId)).rejects.toThrow(
      ConflictException,
    );
  });

  it('WHEN another request rejects it first THEN 409 and no audit entry', async () => {
    const { service, mockPrisma, mockAgentActionLog } = harness;
    mockPrisma.agentProposal.findFirst
      .mockResolvedValueOnce(manual())
      .mockResolvedValueOnce(manual({ status: AgentProposalStatus.REJECTED }));
    mockPrisma.agentProposal.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.completeProposalManually(proposalId)).rejects.toThrow(
      ConflictException,
    );
    expect(mockAgentActionLog.recordInTransaction).not.toHaveBeenCalled();
  });

  it('WHEN the proposal does not exist in the tenant THEN 404', async () => {
    const { service, mockPrisma } = harness;
    mockPrisma.agentProposal.findFirst.mockResolvedValue(null);

    await expect(service.completeProposalManually(proposalId)).rejects.toThrow(
      NotFoundException,
    );
  });

  it.each(['TECH', 'ACCOUNTING', 'DEMO'])(
    'WHEN the role is %s THEN 403 and nothing is read',
    async (role) => {
      const { service, mockPrisma } = harness;
      as(role);

      await expect(
        service.completeProposalManually(proposalId),
      ).rejects.toMatchObject({ status: 403 });
      expect(mockPrisma.agentProposal.findFirst).not.toHaveBeenCalled();
    },
  );
});
