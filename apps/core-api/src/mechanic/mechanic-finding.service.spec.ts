import {
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AgentPolicyTier, AgentProposalStatus } from '@prisma/client';
import { MechanicFindingService } from './mechanic-finding.service.js';
import { MECHANIC_FINDING_ACTION_TYPE } from './mechanic-finding.constants.js';
import {
  MECHANIC_ID,
  TASK_ID,
  TENANT_ID,
  mockPrisma,
  mockRealtimeService,
  mockTenantContext,
  mockSiteAccess,
} from './mechanic.spec.support.js';

const OPEN_TASK = {
  id: TASK_ID,
  status: 'IN_PROGRESS',
  bay_id: null,
  mechanic_id: MECHANIC_ID,
  mechanic_notes: 'Oil leak at filter housing',
  workshop_order_id: 'order-1',
  workshop_order: {
    id: 'order-1',
    site_id: 'site-1',
    status: 'IN_PROGRESS',
    purpose: null,
    mechanic_id: MECHANIC_ID,
    bay_id: null,
  },
};

describe('MechanicFindingService', () => {
  const mockAgentProposals = {
    persistPendingAction: jest.fn(),
  };

  let service: MechanicFindingService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new MechanicFindingService(
      mockPrisma,
      mockTenantContext,
      mockSiteAccess,
      mockAgentProposals as never,
      mockRealtimeService,
    );
  });

  it('rejects submit when mechanic notes are empty', async () => {
    (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue({
      ...OPEN_TASK,
      mechanic_notes: '   ',
    });

    await expect(
      service.submitFinding(MECHANIC_ID, TASK_ID, {}),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('rejects submit for a completed task', async () => {
    (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue({
      ...OPEN_TASK,
      status: 'DONE',
    });

    await expect(
      service.submitFinding(MECHANIC_ID, TASK_ID, {}),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('rejects submit when the order is at another site', async () => {
    (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue({
      ...OPEN_TASK,
      workshop_order: { ...OPEN_TASK.workshop_order, site_id: 'site-other' },
    });

    await expect(
      service.submitFinding(MECHANIC_ID, TASK_ID, {}),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects submit when the task is not visible in the tenant', async () => {
    (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(null);

    await expect(
      service.submitFinding(MECHANIC_ID, TASK_ID, {}),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects foreign media ids for the task', async () => {
    (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
      OPEN_TASK,
    );
    (mockPrisma.workshopMedia.findMany as jest.Mock).mockResolvedValue([
      {
        id: 'media-authorized',
        mime_type: 'image/jpeg',
        caption: null,
      },
    ]);

    await expect(
      service.submitFinding(MECHANIC_ID, TASK_ID, {
        media_ids: ['media-foreign'],
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('creates a pending agent proposal with finding evidence', async () => {
    (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
      OPEN_TASK,
    );
    (mockPrisma.workshopMedia.findMany as jest.Mock).mockResolvedValue([]);
    mockAgentProposals.persistPendingAction.mockResolvedValue({
      id: 'proposal-1',
      trace_id: 'trace-1',
      action_type: MECHANIC_FINDING_ACTION_TYPE,
      status: AgentProposalStatus.PENDING,
      created_at: '2026-12-08T08:41:00.000Z',
    });

    const result = await service.submitFinding(MECHANIC_ID, TASK_ID, {
      command_id: '51500000-0000-4000-8000-000000000538',
    });

    expect(result.proposalId).toBe('proposal-1');
    expect(mockAgentProposals.persistPendingAction).toHaveBeenCalledWith(
      expect.objectContaining({
        action_type: MECHANIC_FINDING_ACTION_TYPE,
        tier: AgentPolicyTier.PROPOSE,
        trace_id: '51500000-0000-4000-8000-000000000538',
      }),
    );
  });

  it('includes all authorized task media when no media_ids are sent', async () => {
    (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
      OPEN_TASK,
    );
    (mockPrisma.workshopMedia.findMany as jest.Mock).mockResolvedValue([
      {
        id: 'media-1',
        mime_type: 'image/jpeg',
        caption: 'pilot customer hose',
      },
      {
        id: 'media-2',
        mime_type: 'image/png',
        caption: null,
      },
    ]);
    mockAgentProposals.persistPendingAction.mockResolvedValue({
      id: 'proposal-1',
      trace_id: 'trace-1',
      action_type: MECHANIC_FINDING_ACTION_TYPE,
      status: AgentProposalStatus.PENDING,
      created_at: '2026-12-08T08:41:00.000Z',
    });

    await service.submitFinding(MECHANIC_ID, TASK_ID, {
      command_id: '51500000-0000-4000-8000-000000000541',
    });

    expect(mockAgentProposals.persistPendingAction).toHaveBeenCalledWith(
      expect.objectContaining({
        payload_json: expect.objectContaining({
          finding: expect.objectContaining({
            media: [
              expect.objectContaining({ id: 'media-1' }),
              expect.objectContaining({ id: 'media-2' }),
            ],
          }),
        }),
      }),
    );
  });

  it('includes only the requested media_ids in the proposal payload', async () => {
    (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
      OPEN_TASK,
    );
    (mockPrisma.workshopMedia.findMany as jest.Mock).mockResolvedValue([
      { id: 'media-1', mime_type: 'image/jpeg', caption: null },
      { id: 'media-2', mime_type: 'image/png', caption: null },
    ]);
    mockAgentProposals.persistPendingAction.mockResolvedValue({
      id: 'proposal-1',
      trace_id: 'trace-1',
      action_type: MECHANIC_FINDING_ACTION_TYPE,
      status: AgentProposalStatus.PENDING,
      created_at: '2026-12-08T08:41:00.000Z',
    });

    await service.submitFinding(MECHANIC_ID, TASK_ID, {
      command_id: '51500000-0000-4000-8000-000000000542',
      media_ids: ['media-1'],
    });

    expect(mockAgentProposals.persistPendingAction).toHaveBeenCalledWith(
      expect.objectContaining({
        payload_json: expect.objectContaining({
          finding: expect.objectContaining({
            media: [expect.objectContaining({ id: 'media-1' })],
          }),
        }),
      }),
    );
  });

  it('attaches no media for an explicit empty media_ids list', async () => {
    (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
      OPEN_TASK,
    );
    (mockPrisma.workshopMedia.findMany as jest.Mock).mockResolvedValue([
      { id: 'media-1', mime_type: 'image/jpeg', caption: null },
    ]);
    mockAgentProposals.persistPendingAction.mockResolvedValue({
      id: 'proposal-1',
      trace_id: 'trace-1',
      action_type: MECHANIC_FINDING_ACTION_TYPE,
      status: AgentProposalStatus.PENDING,
      created_at: '2026-12-08T08:41:00.000Z',
    });

    await service.submitFinding(MECHANIC_ID, TASK_ID, {
      command_id: '51500000-0000-4000-8000-000000000543',
      media_ids: [],
    });

    expect(mockAgentProposals.persistPendingAction).toHaveBeenCalledWith(
      expect.objectContaining({
        payload_json: expect.objectContaining({
          finding: expect.objectContaining({ media: [] }),
        }),
      }),
    );
  });

  it('emits WORKSHOP_TASK UPDATED with entityId and siteId only, no text or proposal id', async () => {
    (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
      OPEN_TASK,
    );
    (mockPrisma.workshopMedia.findMany as jest.Mock).mockResolvedValue([]);
    mockAgentProposals.persistPendingAction.mockResolvedValue({
      id: 'proposal-1',
      trace_id: 'trace-1',
      action_type: MECHANIC_FINDING_ACTION_TYPE,
      status: AgentProposalStatus.PENDING,
      created_at: '2026-12-08T08:41:00.000Z',
    });

    await service.submitFinding(MECHANIC_ID, TASK_ID, {});

    expect(mockRealtimeService.emitEntityUpdated).toHaveBeenCalledTimes(1);
    expect(
      (mockRealtimeService.emitEntityUpdated as jest.Mock).mock.calls[0],
    ).toHaveLength(2); // no techRecipients
    const [tenant, payload] = (
      mockRealtimeService.emitEntityUpdated as jest.Mock
    ).mock.calls[0] as [string, Record<string, unknown>];
    expect(tenant).toBe(TENANT_ID);
    expect(payload).toEqual({
      type: 'WORKSHOP_TASK',
      action: 'UPDATED',
      entityId: TASK_ID,
      siteId: 'site-1',
    });
    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain('Oil leak');
    expect(serialized).not.toContain('proposal-1');
  });

  it('emits no event when persisting the finding fails', async () => {
    (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
      OPEN_TASK,
    );
    (mockPrisma.workshopMedia.findMany as jest.Mock).mockResolvedValue([]);
    mockAgentProposals.persistPendingAction.mockRejectedValue(
      new Error('db down'),
    );

    await expect(
      service.submitFinding(MECHANIC_ID, TASK_ID, {}),
    ).rejects.toThrow('db down');
    expect(mockRealtimeService.emitEntityUpdated).not.toHaveBeenCalled();
  });

  it('emits no event for an idempotent replay', async () => {
    (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
      OPEN_TASK,
    );
    (mockPrisma.workshopMedia.findMany as jest.Mock).mockResolvedValue([]);
    (mockPrisma.agentProposal.findFirst as jest.Mock).mockResolvedValue({
      id: 'proposal-open',
      trace_id: 'trace-x',
      action_type: MECHANIC_FINDING_ACTION_TYPE,
      status: AgentProposalStatus.PENDING,
      createdAt: new Date('2026-12-08T08:41:00.000Z'),
    });

    await service.submitFinding(MECHANIC_ID, TASK_ID, {});

    expect(mockRealtimeService.emitEntityUpdated).not.toHaveBeenCalled();
  });

  it('replays the same proposal for duplicate command_id', async () => {
    (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
      OPEN_TASK,
    );
    (mockPrisma.workshopMedia.findMany as jest.Mock).mockResolvedValue([]);
    (mockPrisma.agentProposal.findFirst as jest.Mock).mockResolvedValue({
      id: 'proposal-existing',
      trace_id: '51500000-0000-4000-8000-000000000538',
      action_type: MECHANIC_FINDING_ACTION_TYPE,
      status: AgentProposalStatus.PENDING,
      payload_json: {
        command_id: '51500000-0000-4000-8000-000000000538',
      },
      preview_json: {},
      createdAt: new Date('2026-12-08T08:41:00.000Z'),
      tenant_id: TENANT_ID,
    });

    const result = await service.submitFinding(MECHANIC_ID, TASK_ID, {
      command_id: '51500000-0000-4000-8000-000000000538',
    });

    expect(result.proposalId).toBe('proposal-existing');
    expect(mockAgentProposals.persistPendingAction).not.toHaveBeenCalled();
  });

  it('returns the open proposal for the same task and text instead of creating another', async () => {
    (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
      OPEN_TASK,
    );
    (mockPrisma.workshopMedia.findMany as jest.Mock).mockResolvedValue([]);
    (mockPrisma.agentProposal.findFirst as jest.Mock).mockResolvedValue({
      id: 'proposal-open',
      trace_id: '51500000-0000-4000-8000-000000000999',
      action_type: MECHANIC_FINDING_ACTION_TYPE,
      status: AgentProposalStatus.PENDING,
      createdAt: new Date('2026-12-08T08:41:00.000Z'),
    });

    const result = await service.submitFinding(MECHANIC_ID, TASK_ID, {});

    expect(result).toMatchObject({
      proposalId: 'proposal-open',
      status: AgentProposalStatus.PENDING,
      createdAt: '2026-12-08T08:41:00.000Z',
    });
    expect(mockAgentProposals.persistPendingAction).not.toHaveBeenCalled();
    expect(mockPrisma.agentProposal.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: TENANT_ID,
          status: AgentProposalStatus.PENDING,
        }),
      }),
    );
  });

  it('rejects duplicate command_id when the stored fingerprint differs', async () => {
    (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
      OPEN_TASK,
    );
    (mockPrisma.workshopMedia.findMany as jest.Mock).mockResolvedValue([]);
    (mockPrisma.agentProposal.findFirst as jest.Mock).mockResolvedValue({
      id: 'proposal-existing',
      trace_id: '51500000-0000-4000-8000-000000000538',
      action_type: MECHANIC_FINDING_ACTION_TYPE,
      status: AgentProposalStatus.PENDING,
      payload_json: {
        command_id: '51500000-0000-4000-8000-000000000538',
      },
      preview_json: {
        mcp_command_idempotency: {
          command_id: '51500000-0000-4000-8000-000000000538',
          args_fingerprint: 'different-fingerprint',
        },
      },
      tenant_id: TENANT_ID,
    });

    await expect(
      service.submitFinding(MECHANIC_ID, TASK_ID, {
        command_id: '51500000-0000-4000-8000-000000000538',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  describe('safety defect mark (AUT-3197)', () => {
    const PROPOSAL = {
      id: 'proposal-1',
      trace_id: 'trace-1',
      action_type: MECHANIC_FINDING_ACTION_TYPE,
      status: AgentProposalStatus.PENDING,
    };

    beforeEach(() => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        OPEN_TASK,
      );
      (mockPrisma.workshopMedia.findMany as jest.Mock).mockResolvedValue([]);
      (mockPrisma.agentProposal.findFirst as jest.Mock).mockResolvedValue(null);
      mockAgentProposals.persistPendingAction.mockResolvedValue({
        ...PROPOSAL,
        created_at: '2026-12-08T08:41:00.000Z',
      });
    });

    it('records the defect with tenant, order and reporting mechanic', async () => {
      await service.submitFinding(MECHANIC_ID, TASK_ID, {
        safety_defect: true,
      });

      expect(mockPrisma.workshopSafetyDefect.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: {
            tenant_id: TENANT_ID,
            proposal_id: 'proposal-1',
            workshop_order_id: 'order-1',
            workshop_task_id: TASK_ID,
            reported_by_employee_id: MECHANIC_ID,
            finding_text: OPEN_TASK.mechanic_notes,
          },
        }),
      );
      expect(mockAgentProposals.persistPendingAction).toHaveBeenCalledWith(
        expect.objectContaining({
          payload_json: expect.objectContaining({ safety_defect: true }),
        }),
      );
    });

    it('records nothing for a finding without the mark', async () => {
      await service.submitFinding(MECHANIC_ID, TASK_ID, {});

      expect(mockPrisma.workshopSafetyDefect.upsert).not.toHaveBeenCalled();
    });

    it('marks an already open finding with the same text', async () => {
      (mockPrisma.agentProposal.findFirst as jest.Mock).mockResolvedValue({
        ...PROPOSAL,
        createdAt: new Date(),
      });

      await service.submitFinding(MECHANIC_ID, TASK_ID, {
        safety_defect: true,
      });

      expect(mockAgentProposals.persistPendingAction).not.toHaveBeenCalled();
      expect(mockPrisma.workshopSafetyDefect.upsert).toHaveBeenCalledTimes(1);
      expect(mockRealtimeService.emitEntityUpdated).toHaveBeenCalledTimes(1);
    });
  });
});
