import { BadRequestException } from '@nestjs/common';
import { AgentSupervisionTriageService } from './agent-supervision-triage.service.js';
import type { SupervisionTriageCandidate } from './agent-supervision-triage-order.js';

function triageRow(
  overrides: Partial<SupervisionTriageCandidate> &
    Pick<SupervisionTriageCandidate, 'kind' | 'entity_id'>,
): SupervisionTriageCandidate {
  return {
    site_id: 'site-1',
    reason: 'TEST',
    created_at: new Date('2026-01-01T00:00:00.000Z'),
    due_at: null,
    record_link: '/test',
    allowed_action: 'OPEN_RECORD',
    ...overrides,
  };
}

describe('AgentSupervisionTriageService', () => {
  const tenantId = 'tenant-1';
  let service: AgentSupervisionTriageService;
  let mockTenantContext: {
    getTenantId: jest.Mock;
    getAuthenticatedUser: jest.Mock;
  };
  let mockSiteContext: {
    listAuthorizedSiteIds: jest.Mock;
    resolveSiteId: jest.Mock;
  };
  let mockProposalReads: {
    listCustomerWaitingTriageCandidates: jest.Mock;
    listPendingApprovalTriageCandidates: jest.Mock;
  };
  let mockEstimateDecisions: {
    listCustomerDecisionTriageCandidates: jest.Mock;
  };
  let mockLoanerVehicles: { listOverdueTriageCandidates: jest.Mock };

  beforeEach(() => {
    mockTenantContext = {
      getTenantId: jest.fn().mockResolvedValue(tenantId),
      getAuthenticatedUser: jest.fn().mockReturnValue({
        userId: 'user-1',
        tenantId,
        role: 'ADMIN',
      }),
    };
    mockSiteContext = {
      listAuthorizedSiteIds: jest.fn().mockResolvedValue(['site-1']),
      resolveSiteId: jest.fn().mockResolvedValue('site-1'),
    };
    mockProposalReads = {
      listCustomerWaitingTriageCandidates: jest.fn().mockResolvedValue([]),
      listPendingApprovalTriageCandidates: jest.fn().mockResolvedValue([]),
    };
    mockLoanerVehicles = {
      listOverdueTriageCandidates: jest.fn().mockResolvedValue([]),
    };
    mockEstimateDecisions = {
      listCustomerDecisionTriageCandidates: jest.fn().mockResolvedValue([]),
    };

    service = new AgentSupervisionTriageService(
      mockTenantContext as never,
      mockSiteContext as never,
      mockProposalReads as never,
      mockLoanerVehicles as never,
      mockEstimateDecisions as never,
    );
  });

  it('fails the request when a triage source loader throws', async () => {
    mockLoanerVehicles.listOverdueTriageCandidates.mockRejectedValue(
      new Error('loaner db down'),
    );

    await expect(service.listTriage({ limit: 20 })).rejects.toThrow(
      'loaner db down',
    );
  });

  it('returns 400 for an invalid cursor', async () => {
    mockLoanerVehicles.listOverdueTriageCandidates.mockResolvedValue([
      triageRow({ kind: 'OVERDUE_LOANER', entity_id: 'l-1' }),
    ]);

    await expect(
      service.listTriage({ limit: 10, cursor: 'bad-cursor' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it.each(['garbage', ''])(
    'returns 400 (not RangeError) for base64url cursor with due_at %j',
    async (dueAt) => {
      mockLoanerVehicles.listOverdueTriageCandidates.mockResolvedValue([
        triageRow({ kind: 'OVERDUE_LOANER', entity_id: 'l-1' }),
        triageRow({ kind: 'OVERDUE_LOANER', entity_id: 'l-2' }),
      ]);
      const cursor = Buffer.from(
        JSON.stringify({
          kind: 'OVERDUE_LOANER',
          due_at: dueAt,
          created_at: '2026-01-01T00:00:00.000Z',
          entity_id: 'l-1',
        }),
        'utf8',
      ).toString('base64url');

      await expect(
        service.listTriage({ limit: 10, cursor }),
      ).rejects.toBeInstanceOf(BadRequestException);
    },
  );

  it('merges and paginates rows from all sources', async () => {
    mockLoanerVehicles.listOverdueTriageCandidates.mockResolvedValue([
      triageRow({ kind: 'OVERDUE_LOANER', entity_id: 'l-1' }),
    ]);
    mockProposalReads.listCustomerWaitingTriageCandidates.mockResolvedValue([
      triageRow({ kind: 'CUSTOMER_WAITING', entity_id: 'c-1' }),
    ]);

    const result = await service.listTriage({ limit: 1 });

    expect(result.data).toHaveLength(1);
    expect(result.data[0].entity_id).toBe('l-1');
    expect(result.next_cursor).not.toBeNull();
  });

  describe('getSummary', () => {
    const now = new Date('2026-03-10T12:00:00.000Z');
    const proposal = (entity_id: string, due_at: string) =>
      triageRow({
        kind: 'PENDING_APPROVAL',
        entity_id,
        due_at: new Date(due_at),
      });

    it('counts the entries of the active site and the proposals expiring today in Vienna', async () => {
      mockSiteContext.listAuthorizedSiteIds.mockResolvedValue([
        'site-1',
        'site-2',
      ]);
      mockProposalReads.listPendingApprovalTriageCandidates.mockResolvedValue([
        proposal('today', '2026-03-10T22:30:00.000Z'),
        proposal('tomorrow-in-vienna', '2026-03-10T23:30:00.000Z'),
      ]);
      mockLoanerVehicles.listOverdueTriageCandidates.mockResolvedValue([
        triageRow({
          kind: 'OVERDUE_LOANER',
          entity_id: 'loaner',
          due_at: new Date('2026-03-10T08:00:00.000Z'),
        }),
      ]);

      await expect(service.getSummary(now)).resolves.toEqual({
        count: 3,
        expires_today_count: 1,
      });
      expect(
        mockProposalReads.listPendingApprovalTriageCandidates,
      ).toHaveBeenCalledWith(tenantId, ['site-1']);
    });

    it('returns zeros for an empty inbox', async () => {
      await expect(service.getSummary(now)).resolves.toEqual({
        count: 0,
        expires_today_count: 0,
      });
    });

    it.each([null, 'site-foreign'])(
      'reads nothing without an authorized active site (%s)',
      async (activeSiteId) => {
        mockSiteContext.resolveSiteId.mockResolvedValue(activeSiteId);

        await expect(service.getSummary(now)).resolves.toEqual({
          count: 0,
          expires_today_count: 0,
        });
        expect(
          mockProposalReads.listPendingApprovalTriageCandidates,
        ).not.toHaveBeenCalled();
      },
    );

    it('rejects a mechanic with 403', async () => {
      mockTenantContext.getAuthenticatedUser.mockReturnValue({
        userId: 'user-1',
        tenantId,
        role: 'TECH',
      });

      await expect(service.getSummary(now)).rejects.toMatchObject({
        status: 403,
      });
    });
  });
});
