import { describe, expect, it, vi } from 'vitest';
import {
  ConflictException,
  ForbiddenException,
  HttpException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  AgentProposalResubmitService,
} from './agent-proposal-resubmit.service.js';
import { resubmitCommandId } from './agent-proposal-successor.js';

const DAY = 24 * 60 * 60 * 1000;

const expired = (over: Record<string, unknown> = {}) => ({
  id: 'old-1',
  tenant_id: 't-1',
  trace_id: 'trace-1',
  action_type: 'invoice.create_draft_from_workshop_order',
  payload_json: { note: 'keep', pinned_billable_digest: 'stale' },
  preview_json: { execution_context: { site_id: 'site-1' } },
  created_by_agent: 'workshop-agent',
  command_id: null,
  tier: 'PROPOSE',
  status: 'EXPIRED',
  createdAt: new Date(Date.now() - 8 * DAY),
  expires_at: new Date(Date.now() - DAY),
  ...over,
});

function setup(
  proposal: ReturnType<typeof expired> | null,
  { role = 'OWNER', successor = null as { id: string } | null, visible = true } = {},
) {
  const findFirst = vi
    .fn()
    .mockImplementation(({ where }: { where: { command_id?: string } }) =>
      Promise.resolve(where.command_id ? successor : proposal),
    );
  const prisma = {
    user: { findUnique: vi.fn().mockResolvedValue({ id: 'user-1' }) },
    tenantMember: { findFirst: vi.fn().mockResolvedValue({ id: 'member-1' }) },
    agentProposal: { findFirst, updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
  };
  const tenantContext = {
    getTenantId: vi.fn().mockResolvedValue('t-1'),
    getAuthenticatedUser: () => ({ userId: 'u', tenantId: 't-1', role }),
  };
  const submissions = {
    submitPendingAction: vi.fn().mockResolvedValue({ id: 'new-1', status: 'PENDING' }),
  };
  const service = new AgentProposalResubmitService(
    prisma as any,
    tenantContext as any,
    { getSiteId: vi.fn().mockResolvedValue('site-1') } as any,
    { siteScope: { isVisible: vi.fn().mockResolvedValue(visible) } } as any,
    submissions as any,
  );
  return { service, submissions, prisma };
}

const codeOf = async (run: Promise<unknown>) => {
  const error = (await run.catch((e: unknown) => e)) as ConflictException;
  return (error.getResponse() as { code?: string }).code;
};

describe('AgentProposalResubmitService', () => {
  it('submits the expired proposal again without the old pins and refers to it', async () => {
    const proposal = expired();
    const { service, submissions } = setup(proposal);

    await expect(service.resubmitProposal('old-1')).resolves.toMatchObject({ id: 'new-1' });

    expect(submissions.submitPendingAction).toHaveBeenCalledWith(
      { action_type: proposal.action_type, payload_json: { note: 'keep' } },
      {
        command_id: resubmitCommandId('t-1', 'old-1'),
        resubmission: true,
        created_by_agent: 'workshop-agent',
        preview_json: {
          resubmitted_from: { id: 'old-1', created_at: proposal.createdAt.toISOString() },
        },
      },
    );
  });

  it('accepts a proposal that lapsed but is still stored as PENDING, and marks it expired', async () => {
    const { service, prisma } = setup(expired({ status: 'PENDING' }));

    await service.resubmitProposal('old-1');

    expect(prisma.agentProposal.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'EXPIRED' } }),
    );
  });

  it('refuses a proposal that has not expired', async () => {
    const { service, submissions } = setup(
      expired({ status: 'PENDING', expires_at: new Date(Date.now() + DAY) }),
    );

    expect(await codeOf(service.resubmitProposal('old-1'))).toBe('AGENT_PROPOSAL_NOT_EXPIRED');
    expect(submissions.submitPendingAction).not.toHaveBeenCalled();
  });

  it('refuses a second successor', async () => {
    const { service, submissions } = setup(expired(), { successor: { id: 'new-1' } });

    expect(await codeOf(service.resubmitProposal('old-1'))).toBe(
      'AGENT_PROPOSAL_ALREADY_RESUBMITTED',
    );
    expect(submissions.submitPendingAction).not.toHaveBeenCalled();
  });

  it('answers the same when a parallel request wins the unique command id', async () => {
    const { service, submissions } = setup(expired());
    submissions.submitPendingAction.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('unique', {
        code: 'P2002',
        clientVersion: 'x',
      }),
    );

    expect(await codeOf(service.resubmitProposal('old-1'))).toBe(
      'AGENT_PROPOSAL_ALREADY_RESUBMITTED',
    );
  });

  it('passes on a failed check of the target', async () => {
    const { service, submissions } = setup(expired());
    submissions.submitPendingAction.mockRejectedValue(
      new ConflictException('Order changed since the proposal was made'),
    );

    await expect(service.resubmitProposal('old-1')).rejects.toThrow('Order changed');
  });

  it.each(['TECH', 'ACCOUNTING'])('answers 403 to %s', async (role) => {
    const { service } = setup(expired(), { role });

    await expect(service.resubmitProposal('old-1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('hides a proposal of a foreign site from SALES', async () => {
    const { service } = setup(expired(), { role: 'SALES', visible: false });

    await expect(service.resubmitProposal('old-1')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('answers 403 when the role may not approve the action', async () => {
    const { service } = setup(expired({ action_type: 'decision.document_sort' }), {
      role: 'SALES',
    });

    await expect(service.resubmitProposal('old-1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('leaves HUMAN_ONLY proposals to manual work', async () => {
    const { service } = setup(expired({ tier: 'HUMAN_ONLY' }));

    await expect(service.resubmitProposal('old-1')).rejects.toBeInstanceOf(
      UnprocessableEntityException,
    );
  });

  it('does not submit for a site other than the simulated one', async () => {
    const { service, submissions } = setup(
      expired({ preview_json: { execution_context: { site_id: 'site-2' } } }),
    );

    await expect(service.resubmitProposal('old-1')).rejects.toThrow();
    expect(submissions.submitPendingAction).not.toHaveBeenCalled();
  });

  it.each([
    ['Order changed since the proposal was made; please review', 409, 'AGENT_PROPOSAL_TARGET_CHANGED'],
    ['VEHICLE_STALE_PROPOSAL: the vehicle data changed since this proposal was created.', 409, 'AGENT_PROPOSAL_DATA_CHANGED'],
  ])('names the refusal "%s" with a stable code', async (message, status, code) => {
    const { service, submissions } = setup(expired());
    submissions.submitPendingAction.mockRejectedValue(new ConflictException(message));

    const error = (await service.resubmitProposal('old-1').catch((e: unknown) => e)) as HttpException;

    expect(error.getStatus()).toBe(status);
    expect(error.getResponse()).toEqual({ code, message });
  });

  it.each([
    { action_type: 'workshop.public_appointment' },
    { api_key_id: 'key-1' },
  ])('does not submit a public API request again (%o)', async (over) => {
    const { service, submissions } = setup(expired(over));

    await expect(codeOf(service.resubmitProposal('old-1'))).resolves.toBe('AGENT_PROPOSAL_ACTION_UNAVAILABLE');
    expect(submissions.submitPendingAction).not.toHaveBeenCalled();
  });
});
