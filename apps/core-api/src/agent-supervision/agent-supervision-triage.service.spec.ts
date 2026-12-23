import { BadRequestException, NotFoundException } from '@nestjs/common';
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
  let mockPrisma: {
    supervisionTriageAck: { findMany: jest.Mock; createMany: jest.Mock };
    loanerBooking: { findMany: jest.Mock };
    workshopOrder: { findMany: jest.Mock };
    workshopTask: { findMany: jest.Mock };
  };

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

    mockPrisma = {
      supervisionTriageAck: {
        findMany: jest.fn().mockResolvedValue([]),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      loanerBooking: { findMany: jest.fn().mockResolvedValue([]) },
      workshopOrder: { findMany: jest.fn().mockResolvedValue([]) },
      workshopTask: { findMany: jest.fn().mockResolvedValue([]) },
    };

    service = new AgentSupervisionTriageService(
      mockTenantContext as never,
      mockSiteContext as never,
      mockProposalReads as never,
      mockLoanerVehicles as never,
      mockEstimateDecisions as never,
      mockPrisma as never,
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

  const loanerRow = (
    reason: string,
    dueAt: string,
  ): SupervisionTriageCandidate =>
    triageRow({
      kind: 'OVERDUE_LOANER',
      entity_id: 'booking-1',
      reason,
      due_at: new Date(dueAt),
      record_link: '/workshop/loaner-vehicles?vehicle=loaner-1',
    });
  const person = (first: string, phone: string | null) => ({
    type: 'PRIVATE',
    company_name: null,
    first_name: first,
    last_name: 'Muster',
    phone,
  });

  it('names customer, phone, plate, order and loaner of each hint within tenant and sites', async () => {
    mockLoanerVehicles.listOverdueTriageCandidates.mockResolvedValue([
      loanerRow('LOANER_RETURN_OVERDUE', '2026-01-02T00:00:00.000Z'),
    ]);
    mockProposalReads.listCustomerWaitingTriageCandidates.mockResolvedValue([
      triageRow({
        kind: 'CUSTOMER_WAITING',
        entity_id: 'task-1',
        record_link: '/workshop/orders/order-2',
      }),
    ]);
    mockPrisma.loanerBooking.findMany.mockResolvedValue([
      {
        id: 'booking-1',
        customer: person('Lena', '+43 1'),
        loaner_vehicle: {
          site_id: 'site-2',
          site: { name: 'Graz' },
          display_name: 'Ersatzwagen 1',
          vehicle: { plate: 'W-LO 1' },
        },
        workshop_order: null,
      },
    ]);
    mockPrisma.workshopOrder.findMany.mockResolvedValue([
      {
        id: 'order-2',
        order_number: 'WO-2',
        site_id: 'site-1',
        site: { name: 'Wien' },
        callback_phone: '+43 2',
        customer: person('Max', '+43 3'),
        vehicle: { plate: 'W-AB 2' },
      },
    ]);

    const result = await service.listTriage({ limit: 20 });

    expect(result.data.map((item) => item.subject)).toEqual([
      {
        customer_name: 'Lena Muster',
        customer_phone: '+43 1',
        vehicle_plate: null,
        order_number: null,
        loaner_name: 'Ersatzwagen 1',
        loaner_plate: 'W-LO 1',
        other_site_name: 'Graz',
      },
      {
        customer_name: 'Max Muster',
        customer_phone: '+43 2',
        vehicle_plate: 'W-AB 2',
        order_number: 'WO-2',
        loaner_name: null,
        loaner_plate: null,
        other_site_name: null,
      },
    ]);
    expect(mockPrisma.loanerBooking.findMany.mock.calls[0]![0].where).toEqual({
      tenant_id: tenantId,
      id: { in: ['booking-1'] },
      loaner_vehicle: { site_id: { in: ['site-1'] } },
    });
    expect(mockPrisma.workshopOrder.findMany.mock.calls[0]![0].where).toEqual({
      tenant_id: tenantId,
      id: { in: ['order-2'] },
      site_id: { in: ['site-1'] },
    });
  });

  it('records a seen mark for a visible hint and hides it until the booking changes', async () => {
    const notPickedUp = loanerRow(
      'LOANER_NOT_PICKED_UP',
      '2026-01-02T00:00:00.000Z',
    );
    mockLoanerVehicles.listOverdueTriageCandidates.mockResolvedValue([
      notPickedUp,
    ]);

    await service.markSeen({
      kind: 'OVERDUE_LOANER',
      entity_id: 'booking-1',
    });

    const stored = mockPrisma.supervisionTriageAck.createMany.mock.calls[0]![0]
      .data[0] as Record<string, string>;
    expect(stored).toMatchObject({
      tenant_id: tenantId,
      acknowledged_by_user_id: 'user-1',
      state_key: 'LOANER_NOT_PICKED_UP:2026-01-02T00:00:00.000Z',
    });

    mockPrisma.supervisionTriageAck.findMany.mockResolvedValue([stored]);
    await expect(service.listTriage({ limit: 20 })).resolves.toMatchObject({
      data: [],
    });

    mockLoanerVehicles.listOverdueTriageCandidates.mockResolvedValue([
      loanerRow('LOANER_RETURN_OVERDUE', '2026-01-05T00:00:00.000Z'),
    ]);
    const overdue = await service.listTriage({ limit: 20 });
    expect(overdue.data).toHaveLength(1);
  });

  it('returns 404 and stores nothing for a hint outside the caller scope', async () => {
    await expect(
      service.markSeen({ kind: 'CUSTOMER_DECISION', entity_id: 'foreign' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(mockPrisma.supervisionTriageAck.createMany).not.toHaveBeenCalled();
  });

  it.each(['TECH', 'ACCOUNTING', 'DEMO'])(
    'returns 403 when %s marks a hint as seen',
    async (role) => {
      mockTenantContext.getAuthenticatedUser.mockReturnValue({
        userId: 'user-1',
        tenantId,
        role,
      });
      await expect(
        service.markSeen({ kind: 'OVERDUE_LOANER', entity_id: 'booking-1' }),
      ).rejects.toMatchObject({ status: 403 });
      expect(mockPrisma.supervisionTriageAck.createMany).not.toHaveBeenCalled();
    },
  );

  it('shows a waiting task again when it waits for the customer a second time', async () => {
    const waiting = triageRow({
      kind: 'CUSTOMER_WAITING',
      entity_id: 'task-1',
    });
    mockProposalReads.listCustomerWaitingTriageCandidates.mockResolvedValue([
      waiting,
    ]);
    mockPrisma.workshopTask.findMany.mockResolvedValue([
      {
        id: 'task-1',
        waiting_customer_since: new Date('2026-01-01T08:00:00.000Z'),
      },
    ]);
    await service.markSeen({ kind: 'CUSTOMER_WAITING', entity_id: 'task-1' });
    const stored = mockPrisma.supervisionTriageAck.createMany.mock.calls[0]![0]
      .data[0] as Record<string, string>;
    mockPrisma.supervisionTriageAck.findMany.mockResolvedValue([stored]);
    await expect(service.listTriage({ limit: 20 })).resolves.toMatchObject({
      data: [],
    });

    // Resumed: not a candidate. Then the mechanic waits for the customer again.
    mockProposalReads.listCustomerWaitingTriageCandidates.mockResolvedValue([]);
    await service.listTriage({ limit: 20 });
    mockProposalReads.listCustomerWaitingTriageCandidates.mockResolvedValue([
      waiting,
    ]);
    mockPrisma.workshopTask.findMany.mockResolvedValue([
      {
        id: 'task-1',
        waiting_customer_since: new Date('2026-01-02T08:00:00.000Z'),
      },
    ]);

    const again = await service.listTriage({ limit: 20 });
    expect(again.data.map((item) => item.entity_id)).toEqual(['task-1']);
  });

  it('shows a seen decision again when its reason changes', async () => {
    const decision = (reason: string) =>
      triageRow({ kind: 'CUSTOMER_DECISION', entity_id: 'notice-1', reason });
    mockEstimateDecisions.listCustomerDecisionTriageCandidates.mockResolvedValue(
      [decision('CUSTOMER_ESTIMATE_APPROVED')],
    );
    await service.markSeen({
      kind: 'CUSTOMER_DECISION',
      entity_id: 'notice-1',
    });
    const stored = mockPrisma.supervisionTriageAck.createMany.mock.calls[0]![0]
      .data[0] as Record<string, string>;
    mockPrisma.supervisionTriageAck.findMany.mockResolvedValue([stored]);
    mockEstimateDecisions.listCustomerDecisionTriageCandidates.mockResolvedValue(
      [decision('CUSTOMER_ESTIMATE_APPROVED_REVIEW_WAITING_TASKS')],
    );

    const result = await service.listTriage({ limit: 20 });
    expect(result.data).toHaveLength(1);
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
