import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { AgentProposalStatus } from '@prisma/client';
import { findLatestMechanicFinding } from './mechanic-latest-finding.js';
import { MECHANIC_FINDING_ACTION_TYPE } from './mechanic-finding.constants.js';
import {
  ORDER_ID,
  TASK_ID,
  TENANT_ID,
  mockPrisma,
} from './mechanic.spec.support.js';

describe('findLatestMechanicFinding', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns null when no finding was sent', async () => {
    (mockPrisma.agentProposal.findFirst as Mock).mockResolvedValue(null);
    await expect(
      findLatestMechanicFinding(mockPrisma, TENANT_ID, TASK_ID, ORDER_ID),
    ).resolves.toBeNull();
  });

  it('maps the newest proposal tenant-scoped with status, time and text', async () => {
    (mockPrisma.agentProposal.findFirst as Mock).mockResolvedValue({
      id: 'p1',
      status: AgentProposalStatus.APPROVED,
      createdAt: new Date('2026-12-08T08:41:00.000Z'),
      payload_json: { finding: { text: '  Discs worn  ' } },
    });

    const result = await findLatestMechanicFinding(
      mockPrisma,
      TENANT_ID,
      TASK_ID,
      ORDER_ID,
    );

    expect(result).toEqual({
      proposalId: 'p1',
      status: AgentProposalStatus.APPROVED,
      createdAt: '2026-12-08T08:41:00.000Z',
      text: 'Discs worn',
      reason: null,
      customerApproved: false,
    });
    expect(mockPrisma.agentProposal.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: TENANT_ID,
          action_type: MECHANIC_FINDING_ACTION_TYPE,
        }),
        orderBy: { createdAt: 'desc' },
      }),
    );
  });

  const sentAt = new Date('2026-12-08T08:41:00.000Z');

  function givenFinding(status: AgentProposalStatus, reason: string | null) {
    (mockPrisma.agentProposal.findFirst as Mock).mockResolvedValue({
      id: 'p1',
      status,
      createdAt: sentAt,
      payload_json: { finding: { text: 'Discs worn' } },
      reason,
    });
  }

  function givenApproval(
    addedIds: string[],
    status: string,
    lineStatus: string | null = null,
  ) {
    (
      mockPrisma.workshopTaskLineItem.findMany as Mock
    ).mockResolvedValueOnce(
      addedIds.map((id) => ({ id, part_execution_status: lineStatus })),
    );
    (
      mockPrisma.workshopEstimateVersion.findFirst as Mock
    ).mockResolvedValueOnce({
      status,
      snapshot: { lines: [{ source_line_id: 'line-1' }] },
    });
  }

  const latest = () =>
    findLatestMechanicFinding(mockPrisma, TENANT_ID, TASK_ID, ORDER_ID);

  it('returns the rejection reason of a rejected finding only', async () => {
    givenFinding(AgentProposalStatus.REJECTED, '  Only an oil change ');
    await expect(latest()).resolves.toMatchObject({
      reason: 'Only an oil change',
      customerApproved: false,
    });

    givenFinding(AgentProposalStatus.FAILED, 'PrismaClientKnownRequestError');
    await expect(latest()).resolves.toMatchObject({ reason: null });
  });

  it.each([AgentProposalStatus.EXECUTED, AgentProposalStatus.PENDING])(
    'reports customer approval for a %s finding once an added line is approved',
    async (status) => {
      givenFinding(status, null);
      givenApproval(['line-1'], 'APPROVED');

      await expect(latest()).resolves.toMatchObject({
        status,
        customerApproved: true,
      });
      expect(mockPrisma.workshopTaskLineItem.findMany).toHaveBeenCalledWith({
        where: {
          tenant_id: TENANT_ID,
          workshop_task_id: TASK_ID,
          createdAt: { gt: sentAt },
        },
        select: { id: true, part_execution_status: true },
      });
      expect(mockPrisma.workshopEstimateVersion.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ tenant_id: TENANT_ID }),
        }),
      );
    },
  );

  it('also reads the lines of the task the accepted finding created (AUT-4825)', async () => {
    (mockPrisma.agentProposal.findFirst as Mock).mockResolvedValue({
      id: 'p1',
      status: AgentProposalStatus.EXECUTED,
      createdAt: sentAt,
      payload_json: { finding: { text: 'Discs worn' } },
      preview_json: { created_task_id: 'task-new' },
      reason: null,
    });
    givenApproval(['line-1'], 'APPROVED');

    await expect(latest()).resolves.toMatchObject({ customerApproved: true });
    expect(mockPrisma.workshopTaskLineItem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: TENANT_ID,
          workshop_task_id: { in: [TASK_ID, 'task-new'] },
          createdAt: { gt: sentAt },
        },
      }),
    );
  });

  it.each([
    [
      'the added line is not in the approved version',
      ['line-2'],
      'APPROVED',
      null,
    ],
    ['the newest decision is a decline', ['line-1'], 'DECLINED', null],
    ['the approved line was cancelled', ['line-1'], 'APPROVED', 'CANCELLED'],
  ])(
    'reports no customer approval when %s',
    async (_name, ids, status, lineStatus) => {
      givenFinding(AgentProposalStatus.EXECUTED, null);
      givenApproval(ids, status, lineStatus);

      await expect(latest()).resolves.toMatchObject({
        customerApproved: false,
      });
    },
  );

  it('reports no customer approval without a line added after the finding', async () => {
    givenFinding(AgentProposalStatus.EXECUTED, null);

    await expect(latest()).resolves.toMatchObject({ customerApproved: false });
    expect(mockPrisma.workshopEstimateVersion.findFirst).not.toHaveBeenCalled();
  });
});
