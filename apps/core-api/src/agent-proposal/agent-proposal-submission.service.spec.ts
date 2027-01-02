import { beforeEach, describe, expect, it } from 'vitest';
import {
  BadRequestException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ZodError } from 'zod';
import { AgentPolicyTier, AgentProposalStatus, Prisma } from '@prisma/client';
import {
  createAgentProposalSpecHarness,
  createMockProposal,
  tenantId,
  traceId,
} from './agent-proposal.spec.support.js';

describe('AgentProposalSubmissionService', () => {
  let h: ReturnType<typeof createAgentProposalSpecHarness>;

  beforeEach(() => {
    h = createAgentProposalSpecHarness();
  });

  it('creates a PENDING proposal with the caller trace id and PROPOSE tier by default', async () => {
    h.mockPrisma.agentProposal.create.mockResolvedValue(createMockProposal());

    await h.submissions.createProposal({
      action_type: 'customer.update',
      payload_json: { customer_id: 'c-1' },
      trace_id: 'trace-9',
    });

    expect(h.mockPrisma.agentProposal.create).toHaveBeenCalledWith({
      data: {
        tenant_id: tenantId,
        trace_id: 'trace-9',
        action_type: 'customer.update',
        payload_json: { customer_id: 'c-1' },
        preview_json: Prisma.JsonNull,
        tier: AgentPolicyTier.PROPOSE,
        status: AgentProposalStatus.PENDING,
      },
    });
  });

  it('stores a flat customer.update payload in the checked form (AUT-2788)', async () => {
    h.mockPrisma.agentProposal.create.mockResolvedValue(createMockProposal());
    h.mockSubmitPayloadNormalizer.normalize.mockResolvedValueOnce({
      action: 'customer.update',
      customer_id: 'c-1',
      changes: { phone: '+43 664 1' },
      before_digest: 'abc',
    });

    await h.submissions.createProposal({
      action_type: 'customer.update',
      payload_json: { customer_id: 'c-1', phone: '+43 664 1' },
    });

    expect(h.mockSubmitPayloadNormalizer.normalize).toHaveBeenCalledWith(
      'customer.update',
      { customer_id: 'c-1', phone: '+43 664 1' },
    );
    expect(h.mockPrisma.agentProposal.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        payload_json: expect.objectContaining({ before_digest: 'abc' }),
      }),
    });
  });

  it('rejects an unknown action type with its own code and stores nothing', async () => {
    h.mockAgentPolicyService.getEffectiveRule.mockResolvedValue(null);

    await expect(
      h.submissions.createProposal({
        action_type: 'foo.bar',
        payload_json: {},
      }),
    ).rejects.toMatchObject({
      response: { code: 'AGENT_PROPOSAL_ACTION_TYPE_UNKNOWN' },
    });
    expect(h.mockPrisma.agentProposal.create).not.toHaveBeenCalled();
  });

  it('records a known type without an executor as manual-only (HUMAN_ONLY)', async () => {
    h.mockPrisma.agentProposal.create.mockResolvedValue(createMockProposal());

    await h.submissions.createProposal({
      action_type: 'sales_order.apply_discount',
      payload_json: { sales_order_id: 'so-1', discount_percent: 5 },
    });

    expect(h.mockPrisma.agentProposal.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action_type: 'sales_order.apply_discount',
        tier: AgentPolicyTier.HUMAN_ONLY,
      }),
    });
  });

  it('records a HUMAN_ONLY-floor type without a platform rule as manual-only', async () => {
    h.mockAgentPolicyService.getEffectiveRule.mockResolvedValue(null);
    h.mockPrisma.agentProposal.create.mockResolvedValue(createMockProposal());

    await h.submissions.createProposal({
      action_type: 'payment.refund_customer',
      tier: AgentPolicyTier.HUMAN_ONLY,
      payload_json: { amount_cents: 4500 },
    });

    expect(h.mockPrisma.agentProposal.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ tier: AgentPolicyTier.HUMAN_ONLY }),
    });
  });

  it.each([AgentPolicyTier.PROPOSE, AgentPolicyTier.AUTO])(
    'rejects an invalid payload of an executable type with its own code, not the validator text (tier %s)',
    async (tier) => {
      h.mockDryRun.executeInRollbackTransaction.mockRejectedValue(
        new ZodError([
          { code: 'custom', path: ['plate'], message: 'raw zod text' },
        ]),
      );

      const failure = await h.submissions
        .createProposal({
          action_type: 'customer.update',
          payload_json: {},
          tier,
        })
        .catch((error: unknown) => error);

      expect(failure).toMatchObject({
        response: { code: 'AGENT_PROPOSAL_PAYLOAD_INVALID' },
      });
      expect(JSON.stringify((failure as Error).message)).not.toContain(
        'raw zod',
      );
      expect(h.mockPrisma.agentProposal.create).not.toHaveBeenCalled();
    },
  );

  it('generates a trace id when the caller does not supply one', async () => {
    h.mockPrisma.agentProposal.create.mockResolvedValue(createMockProposal());

    await h.submissions.createProposal({
      action_type: 'customer.update',
      payload_json: {},
    });

    expect(h.mockPrisma.agentProposal.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        trace_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      }),
    });
  });

  it('persists a pending action without a creating agent unless one is given', async () => {
    h.mockPrisma.agentProposal.create.mockResolvedValue(createMockProposal());
    const input = {
      action_type: 'customer.update',
      payload_json: {},
      preview_json: { provisional: true },
      tier: AgentPolicyTier.PROPOSE,
      trace_id: traceId,
    };

    await h.submissions.persistPendingAction(input);
    expect(h.mockPrisma.agentProposal.create).toHaveBeenLastCalledWith({
      data: expect.objectContaining({
        created_by_agent: null,
        status: AgentProposalStatus.PENDING,
        trace_id: traceId,
      }),
    });

    await h.submissions.persistPendingAction({
      ...input,
      created_by_agent: 'agent-7',
    });
    expect(h.mockPrisma.agentProposal.create).toHaveBeenLastCalledWith({
      data: expect.objectContaining({ created_by_agent: 'agent-7' }),
    });
  });

  it('simulates a PROPOSE action and stores the preview as provisional with no site', async () => {
    h.mockDryRun.executeInRollbackTransaction.mockResolvedValue({
      result: { id: 'c-1' },
      wouldChange: [{ type: 'update', entity: 'Customer' }],
    });
    h.mockPrisma.agentProposal.create.mockResolvedValue(createMockProposal());

    await h.submissions.submitPendingAction({
      action_type: 'customer.update',
      payload_json: { customer_id: 'c-1' },
    });

    expect(h.mockAgentActionLog.record).toHaveBeenCalledWith(
      expect.objectContaining({
        actionType: 'customer.update',
        status: 'PROPOSED',
        resultSummary: {
          would_change: [{ type: 'update', entity: 'Customer' }],
        },
      }),
    );
    const createdData = h.mockPrisma.agentProposal.create.mock.calls[0][0].data;
    expect(createdData.preview_json).toEqual({
      result: { id: 'c-1' },
      would_change: [{ type: 'update', entity: 'Customer' }],
      provisional: true,
    });
  });

  it.each([
    [AgentPolicyTier.AUTO, true],
    [AgentPolicyTier.HUMAN_ONLY, false],
  ])('a resubmission rated %s is stored: %s (AUT-2799)', async (tier, stored) => {
    h.mockDryRun.executeInRollbackTransaction.mockResolvedValue({
      result: {},
      wouldChange: [],
    });
    h.mockAgentPolicyService.evaluate.mockResolvedValue({ tier, reasons: [] });
    h.mockPrisma.agentProposal.create.mockResolvedValue(createMockProposal());

    const run = h.submissions.submitPendingAction(
      { action_type: 'customer.update', payload_json: { customer_id: 'c-1' } },
      { resubmission: true, created_by_agent: 'service-agent' },
    );

    if (stored) {
      await run;
      expect(h.mockPrisma.agentProposal.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          tier: AgentPolicyTier.PROPOSE,
          created_by_agent: 'service-agent',
        }),
      });
    } else {
      await expect(run).rejects.toThrow(UnprocessableEntityException);
      expect(h.mockPrisma.agentProposal.create).not.toHaveBeenCalled();
    }
  });

  it('refuses to store a workshop order simulated in a site that is no longer active', async () => {
    h.mockDryRun.executeInRollbackTransaction.mockImplementation(async () => {
      h.mockSiteContext.getSiteId.mockResolvedValue('site-2');
      return { result: {}, wouldChange: [] };
    });

    await expect(
      h.submissions.submitPendingAction({
        action_type: 'workshop_order.create',
        payload_json: { status: 'SCHEDULED' },
      }),
    ).rejects.toThrow(UnprocessableEntityException);
    expect(h.mockAgentActionLog.record).not.toHaveBeenCalled();
    expect(h.mockPrisma.agentProposal.create).not.toHaveBeenCalled();
  });

  it('enriches workshop_order.mechanic_finding before simulating', async () => {
    h.mockDryRun.executeInRollbackTransaction.mockResolvedValue({
      result: { workshop_task_id: 'task-1', workshop_order_id: 'order-1' },
      wouldChange: [],
    });
    h.mockPrisma.agentProposal.create.mockResolvedValue(createMockProposal());
    h.mockSubmitPayloadNormalizer.normalize.mockImplementation(
      async (_actionType: string, input: unknown) => ({
        ...(input as object),
        pinned_media_ids: [],
      }),
    );

    await h.submissions.submitPendingAction({
      action_type: 'workshop_order.mechanic_finding',
      payload_json: {
        workshop_order_id: '51500000-0000-4000-8000-000000000601',
        workshop_task_id: '51500000-0000-4000-8000-000000000602',
        description: 'brake pads worn below limit',
        media_ids: [],
      },
    });

    expect(h.mockSubmitPayloadNormalizer.normalize).toHaveBeenCalledWith(
      'workshop_order.mechanic_finding',
      expect.objectContaining({
        description: 'brake pads worn below limit',
      }),
    );
    expect(h.mockDryRun.executeInRollbackTransaction).toHaveBeenCalled();
  });

  it('rejects actions without an executor before simulating them', async () => {
    await expect(
      h.submissions.submitPendingAction({
        action_type: 'unknown.action',
        payload_json: {},
      }),
    ).rejects.toThrow(BadRequestException);
    expect(h.mockDryRun.executeInRollbackTransaction).not.toHaveBeenCalled();
  });
});
