import { AgentProposalStatus } from '@prisma/client';
import { findLatestMechanicFinding } from './mechanic-latest-finding.js';
import { MECHANIC_FINDING_ACTION_TYPE } from './mechanic-finding.constants.js';
import { TASK_ID, TENANT_ID, mockPrisma } from './mechanic.spec.support.js';

describe('findLatestMechanicFinding', () => {
  beforeEach(() => jest.clearAllMocks());

  it('returns null when no finding was sent', async () => {
    (mockPrisma.agentProposal.findFirst as jest.Mock).mockResolvedValue(null);
    await expect(
      findLatestMechanicFinding(mockPrisma, TENANT_ID, TASK_ID),
    ).resolves.toBeNull();
  });

  it('maps the newest proposal tenant-scoped with status, time and text', async () => {
    (mockPrisma.agentProposal.findFirst as jest.Mock).mockResolvedValue({
      id: 'p1',
      status: AgentProposalStatus.APPROVED,
      createdAt: new Date('2026-12-08T08:41:00.000Z'),
      payload_json: { finding: { text: '  Discs worn  ' } },
    });

    const result = await findLatestMechanicFinding(
      mockPrisma,
      TENANT_ID,
      TASK_ID,
    );

    expect(result).toEqual({
      proposalId: 'p1',
      status: AgentProposalStatus.APPROVED,
      createdAt: '2026-12-08T08:41:00.000Z',
      text: 'Discs worn',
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
});
