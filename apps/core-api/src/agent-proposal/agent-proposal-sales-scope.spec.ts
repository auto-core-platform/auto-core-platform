import { beforeEach, describe, expect, it } from 'vitest';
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
        args.select.order_number ? [] : [{ id: 'order-in', site_id: 'site-1' }],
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

    const error = await h.service
      .approveProposal(proposalId)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ForbiddenException);
    expect(error).toMatchObject({
      response: { code: 'AGENT_PROPOSAL_ACTION_NOT_PERMITTED' },
      status: 403,
    });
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

  it('pages past foreign rows until limit in-scope proposals are found', async () => {
    const foreign = (n: number) =>
      createMockProposal({
        id: `f-${n}`,
        trace_id: `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`,
        payload_json: { order_id: 'order-out' },
      });
    const mine = createMockProposal({
      id: 'p-old-in-scope',
      trace_id: '00000000-0000-0000-0000-0000000000ff',
      payload_json: { order_id: 'order-in' },
    });
    // limit 2 -> batch size 100: 100 foreign rows first, the in-scope row only in batch two.
    const first = Array.from({ length: 100 }, (_, n) => foreign(n + 1));
    // The page scan reads two batches; the count scan then reads everything.
    h.mockPrisma.agentProposal.findMany
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce([mine])
      .mockResolvedValueOnce([...first, mine]);
    h.mockPrisma.workshopOrder.findMany.mockImplementation(
      async (args: { select: Record<string, boolean> }) =>
        args.select.order_number ? [] : [{ id: 'order-in', site_id: 'site-1' }],
    );

    const result = await h.reads.listProposals({ limit: 2 });

    expect(result.data.map((p) => p.id)).toEqual(['p-old-in-scope']);
    expect(result.total).toBe(1);
    expect(result.next_cursor).toBeNull();
    expect(h.mockPrisma.agentProposal.findMany).toHaveBeenCalledTimes(3);
    expect(h.mockPrisma.agentProposal.findMany.mock.calls[1][0]).toMatchObject({
      where: {
        AND: [
          {
            OR: [
              { createdAt: { lt: first[99].createdAt } },
              { createdAt: first[99].createdAt, id: { lt: 'f-100' } },
            ],
          },
        ],
      },
    });
  });

  it('counts and pages only proposals in scope', async () => {
    const mine = (n: number) =>
      createMockProposal({
        id: `p-${n}`,
        trace_id: `00000000-0000-0000-0000-00000000010${n}`,
        payload_json: { order_id: 'order-in' },
      });
    const foreign = createMockProposal({
      id: 'f-1',
      trace_id: '00000000-0000-0000-0000-000000000200',
      payload_json: { order_id: 'order-out' },
    });
    h.mockPrisma.agentProposal.findMany.mockResolvedValue([
      mine(1),
      foreign,
      mine(2),
    ]);
    h.mockPrisma.workshopOrder.findMany.mockImplementation(
      async (args: { select: Record<string, boolean> }) =>
        args.select.order_number ? [] : [{ id: 'order-in', site_id: 'site-1' }],
    );

    const result = await h.reads.listProposals({ limit: 1 });

    expect(result.data.map((p) => p.id)).toEqual(['p-1']);
    expect(result.total).toBe(2);
    expect(result.next_cursor).toEqual(expect.any(String));
    expect(h.mockPrisma.agentProposal.count).not.toHaveBeenCalled();
  });

  it('reports an unknown total and resumes when the bounded scan stops early', async () => {
    const batch = (args: { take: number }) =>
      Array.from({ length: args.take }, (_, n) =>
        createMockProposal({
          id: `f-${n}`,
          payload_json: { order_id: 'order-out' },
        }),
      );
    h.mockPrisma.agentProposal.findMany.mockImplementation(
      async (args: { take: number }) => batch(args),
    );
    h.mockPrisma.workshopOrder.findMany.mockResolvedValue([]);

    const result = await h.reads.listProposals({ limit: 1 });

    expect(result.data).toEqual([]);
    expect(result.total).toBeNull();
    expect(result.next_cursor).toEqual(expect.any(String));
  });
});
