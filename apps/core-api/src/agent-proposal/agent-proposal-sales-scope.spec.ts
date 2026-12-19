import { ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  createAgentProposalSpecHarness,
  createMockProposal,
  proposalId,
  tenantId,
  traceId,
} from './agent-proposal.spec.support.js';

describe('Agent proposals for SALES (AUT-2792)', () => {
  let h: ReturnType<typeof createAgentProposalSpecHarness>;

  beforeEach(() => {
    h = createAgentProposalSpecHarness();
    h.mockTenantContext.getAuthenticatedUser.mockReturnValue({
      userId: 'fb-sales',
      email: 'sales@example.com',
      tenantId,
      role: 'SALES',
    });
    h.mockPrisma.agentProposal.updateMany.mockResolvedValue({ count: 0 });
  });

  it('lists only proposals of the own sites and own submissions', async () => {
    const own = createMockProposal({
      id: 'p-own-site',
      trace_id: '00000000-0000-0000-0000-0000000000a1',
      payload_json: { order_id: 'order-in' },
    });
    const foreign = createMockProposal({
      id: 'p-foreign',
      trace_id: '00000000-0000-0000-0000-0000000000a2',
      payload_json: { order_id: 'order-out' },
    });
    const submitted = createMockProposal({
      id: 'p-submitted',
      trace_id: '00000000-0000-0000-0000-0000000000a3',
      payload_json: { order_id: 'order-out' },
    });
    h.mockPrisma.agentProposal.findMany.mockResolvedValue([
      own,
      foreign,
      submitted,
    ]);
    h.mockPrisma.workshopOrder.findMany.mockImplementation(
      async (args: { select: Record<string, boolean> }) =>
        args.select.order_number
          ? []
          : [{ id: 'order-in', site_id: 'site-1' }],
    );
    h.mockPrisma.agentActionLog.findMany.mockResolvedValue([
      { trace_id: submitted.trace_id },
    ]);

    const result = await h.reads.listProposals({});

    expect(result.data.map((p) => p.id)).toEqual(['p-own-site', 'p-submitted']);
    expect(h.mockPrisma.agentActionLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: tenantId }),
      }),
    );
  });

  it('marks admin-only target actions as blocked on the card', async () => {
    h.mockPrisma.agentProposal.findMany.mockResolvedValue([
      createMockProposal({
        action_type: 'decision.document_sort',
        payload_json: {},
      }),
    ]);

    const result = await h.reads.listProposals({});

    expect(result.data[0]?.approval_blocked_code).toBe(
      'AGENT_PROPOSAL_ACTION_NOT_PERMITTED',
    );
  });

  it('answers 403 AGENT_PROPOSAL_ACTION_NOT_PERMITTED when approving a blocked action', async () => {
    h.mockPrisma.agentProposal.findFirst.mockResolvedValue(
      createMockProposal({
        action_type: 'decision.import_row_match',
        payload_json: {},
      }),
    );

    await expect(h.service.approveProposal(proposalId)).rejects.toMatchObject({
      response: { code: 'AGENT_PROPOSAL_ACTION_NOT_PERMITTED' },
      status: 403,
    });
    await expect(h.service.approveProposal(proposalId)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('answers 404 when approving or rejecting a proposal outside the own sites', async () => {
    h.mockPrisma.agentProposal.findFirst.mockResolvedValue(
      createMockProposal({ trace_id: traceId }),
    );

    await expect(h.service.approveProposal(proposalId)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      h.service.rejectProposal(proposalId, { reason: 'x' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
