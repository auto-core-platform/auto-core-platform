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
  let mockSiteContext: { listAuthorizedSiteIds: jest.Mock };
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
      },
      {
        customer_name: 'Max Muster',
        customer_phone: '+43 2',
        vehicle_plate: 'W-AB 2',
        order_number: 'WO-2',
        loaner_name: null,
        loaner_plate: null,
      },
    ]);
    for (const query of [
      mockPrisma.loanerBooking.findMany,
      mockPrisma.workshopOrder.findMany,
    ]) {
      expect(JSON.stringify(query.mock.calls[0])).toContain(tenantId);
      expect(JSON.stringify(query.mock.calls[0])).toContain('site-1');
    }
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
});
