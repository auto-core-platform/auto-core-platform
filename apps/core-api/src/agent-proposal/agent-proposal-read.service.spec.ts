import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { AgentProposalStatus, WorkshopTaskStatus } from '@prisma/client';
import { resubmitCommandId } from './agent-proposal-successor.js';
import {
  createAgentProposalSpecHarness,
  createMockProposal,
  tenantId,
  userId,
} from './agent-proposal.spec.support.js';
import { encodeProposalCursor } from './agent-proposal-page.js';

describe('AgentProposalReadService', () => {
  let h: ReturnType<typeof createAgentProposalSpecHarness>;

  beforeEach(() => {
    h = createAgentProposalSpecHarness();
  });

  it('resolves the decider name and email in one tenant-scoped lookup', async () => {
    h.mockPrisma.user.findMany.mockResolvedValue([
      {
        id: userId,
        email: 'sam@example.com',
        firstName: 'Sam',
        lastName: 'Supervisor',
      },
    ]);
    const decided = createMockProposal({
      status: AgentProposalStatus.APPROVED,
      decided_by: userId,
      decided_at: new Date('2026-01-02T00:00:00.000Z'),
    });

    const result = await h.reads.toResponseWithDecider(tenantId, decided);

    expect(result.decided_by_name).toBe('Sam Supervisor');
    expect(result.decided_by_email).toBe('sam@example.com');
    expect(result.decided_at).toBe('2026-01-02T00:00:00.000Z');
    expect(h.mockPrisma.user.findMany).toHaveBeenCalledTimes(1);
    expect(h.mockPrisma.user.findMany).toHaveBeenCalledWith({
      where: {
        id: { in: [userId] },
        memberships: { some: { tenant_id: tenantId } },
      },
      select: { id: true, email: true, firstName: true, lastName: true },
    });
  });

  it('does not look up a decider for a proposal nobody has decided', async () => {
    const result = await h.reads.toResponseWithDecider(
      tenantId,
      createMockProposal(),
    );

    expect(result.decided_by_name).toBeNull();
    expect(result.decided_by_email).toBeNull();
    expect(h.mockPrisma.user.findMany).not.toHaveBeenCalled();
  });

  it('refuses to list proposals for roles without supervision access', async () => {
    h.mockTenantContext.getAuthenticatedUser.mockReturnValue({
      userId: 'fb-user-2',
      tenantId,
      role: 'TECH',
    });

    await expect(h.reads.listProposals({})).rejects.toThrow(ForbiddenException);
    expect(h.mockPrisma.agentProposal.updateMany).not.toHaveBeenCalled();
  });

  it('expires overdue pending proposals before listing, tenant-scoped', async () => {
    h.mockPrisma.agentProposal.findMany.mockResolvedValue([]);

    await h.reads.listProposals({ limit: 10 });

    expect(h.mockPrisma.agentProposal.updateMany).toHaveBeenCalledWith({
      where: {
        tenant_id: tenantId,
        status: AgentProposalStatus.PENDING,
        expires_at: { lt: expect.any(Date) },
      },
      data: { status: AgentProposalStatus.EXPIRED },
    });
    expect(h.mockPrisma.agentProposal.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenant_id: tenantId }, take: 11 }),
    );
  });

  it('returns the total and a cursor that continues after the last row', async () => {
    const createdAt = new Date('2026-01-02T00:00:00.000Z');
    const rows = ['p-3', 'p-2', 'p-1'].map((id) =>
      createMockProposal({ id, createdAt }),
    );
    h.mockPrisma.agentProposal.findMany.mockResolvedValue(rows);
    h.mockPrisma.agentProposal.count.mockResolvedValue(147);

    const first = await h.reads.listProposals({ limit: 2 });

    expect(first.data.map((p) => p.id)).toEqual(['p-3', 'p-2']);
    expect(first.total).toBe(147);
    expect(h.mockPrisma.agentProposal.count).toHaveBeenCalledWith({
      where: { tenant_id: tenantId },
    });

    h.mockPrisma.agentProposal.findMany.mockResolvedValue([rows[2]]);
    h.mockPrisma.agentProposal.count.mockClear();
    const second = await h.reads.listProposals({
      limit: 2,
      status: AgentProposalStatus.REJECTED,
      cursor: first.next_cursor!,
    });

    expect(h.mockPrisma.agentProposal.findMany).toHaveBeenLastCalledWith({
      where: {
        tenant_id: tenantId,
        status: AgentProposalStatus.REJECTED,
        AND: [
          {
            OR: [
              { createdAt: { lt: createdAt } },
              { createdAt, id: { lt: 'p-2' } },
            ],
          },
        ],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 3,
    });
    expect(second.next_cursor).toBeNull();
    expect(second.total).toBeNull();
    expect(h.mockPrisma.agentProposal.count).not.toHaveBeenCalled();
  });

  it('rejects a cursor it did not issue', async () => {
    await expect(h.reads.listProposals({ cursor: 'nonsense' })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('loads each referenced workshop order once for a list', async () => {
    h.mockPrisma.agentProposal.findMany.mockResolvedValue([
      createMockProposal({ id: 'p-1', payload_json: { order_id: 'wo-1' } }),
      createMockProposal({ id: 'p-2', payload_json: { order_id: 'wo-1' } }),
    ]);

    await h.reads.listProposals({});

    expect(h.mockPrisma.workshopOrder.findMany).toHaveBeenCalledTimes(1);
    expect(h.mockPrisma.workshopOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: tenantId,
          site_id: { in: ['site-1'] },
          id: { in: ['wo-1'] },
        },
      }),
    );
  });

  it('AUT-2790: returns the resolved customer and current values on a list', async () => {
    h.mockPrisma.agentProposal.findMany.mockResolvedValue([
      createMockProposal({
        id: 'p-1',
        action_type: 'customer.update',
        payload_json: { customer_id: 'cu-1', changes: { phone: '+43 2' } },
      }),
    ]);
    h.mockPrisma.customer.findMany.mockResolvedValue([
      {
        id: 'cu-1',
        type: 'PRIVATE',
        company_name: null,
        first_name: 'Stefan',
        last_name: 'Pichler',
        phone: '+43 1',
        email: null,
        address_street: null,
        address_zip: null,
        address_city: null,
        address_country: null,
      },
    ]);

    const result = await h.reads.listProposals({});

    expect(result.data[0].subject_context).toMatchObject({
      customer: { id: 'cu-1', label: 'Stefan Pichler' },
      customer_current: { phone: '+43 1' },
    });
    expect(h.mockPrisma.customer.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: tenantId }),
      }),
    );
  });

  it('skips the order lookup and returns no order context without authorized sites', async () => {
    h.mockSiteContext.listAuthorizedSiteIds.mockResolvedValue([]);
    h.mockPrisma.agentProposal.findMany.mockResolvedValue([
      createMockProposal({ payload_json: { order_id: 'wo-1' } }),
    ]);

    const result = await h.reads.listProposals({});

    expect(h.mockPrisma.workshopOrder.findMany).not.toHaveBeenCalled();
    expect(result.data[0].workshop_order_summary).toBeNull();
  });

  it('returns no pending-approval triage rows without authorized sites', async () => {
    h.mockSiteContext.listAuthorizedSiteIds.mockResolvedValue([]);

    const rows = await h.reads.listPendingApprovalTriageCandidates(
      tenantId,
      [],
    );

    expect(rows).toEqual([]);
    expect(h.mockPrisma.agentProposal.findMany).not.toHaveBeenCalled();
  });

  it('scopes pending-approval triage rows to authorized workshop order sites', async () => {
    h.mockPrisma.agentProposal.findMany.mockResolvedValue([
      createMockProposal({
        id: 'allowed',
        action_type: 'workshop_order.add_line',
        payload_json: { order_id: 'wo-allowed' },
        expires_at: new Date('2099-01-01T00:00:00.000Z'),
      }),
      createMockProposal({
        id: 'other-site',
        action_type: 'workshop_order.add_line',
        payload_json: { order_id: 'wo-other' },
        expires_at: new Date('2099-01-01T00:00:00.000Z'),
      }),
    ]);
    h.mockPrisma.workshopOrder.findMany.mockResolvedValue([
      { id: 'wo-allowed', site_id: 'site-1' },
    ]);

    const rows = await h.reads.listPendingApprovalTriageCandidates(tenantId, [
      'site-1',
    ]);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: 'PENDING_APPROVAL',
      entity_id: 'allowed',
      site_id: 'site-1',
      reason: 'AGENT_PROPOSAL_PENDING',
      allowed_action: 'APPROVE_REJECT',
    });
  });

  it('drops pending-approval triage when the workshop order is outside authorized sites even if preview has a site', async () => {
    h.mockPrisma.agentProposal.findMany.mockResolvedValue([
      createMockProposal({
        id: 'preview-only',
        action_type: 'workshop_order.add_line',
        payload_json: { order_id: 'wo-other' },
        preview_json: {
          execution_context: { site_id: 'site-1' },
        },
        expires_at: new Date('2099-01-01T00:00:00.000Z'),
      }),
    ]);
    h.mockPrisma.workshopOrder.findMany.mockResolvedValue([]);

    const rows = await h.reads.listPendingApprovalTriageCandidates(tenantId, [
      'site-1',
    ]);

    expect(rows).toEqual([]);
  });

  it('scopes invoice.finalize triage to its order site and drops it for foreign sites', async () => {
    h.mockPrisma.agentProposal.findMany.mockResolvedValue([
      createMockProposal({
        id: 'finalize-allowed',
        action_type: 'invoice.finalize',
        payload_json: { workshop_order_id: 'wo-allowed' },
        expires_at: new Date('2099-01-01T00:00:00.000Z'),
      }),
      createMockProposal({
        id: 'finalize-other',
        action_type: 'invoice.finalize',
        payload_json: { workshop_order_id: 'wo-other' },
        expires_at: new Date('2099-01-01T00:00:00.000Z'),
      }),
    ]);
    h.mockPrisma.workshopOrder.findMany.mockResolvedValue([
      { id: 'wo-allowed', site_id: 'site-1' },
    ]);

    const rows = await h.reads.listPendingApprovalTriageCandidates(tenantId, [
      'site-1',
    ]);

    expect(rows.map((row) => [row.entity_id, row.site_id])).toEqual([
      ['finalize-allowed', 'site-1'],
    ]);
  });

  it('includes tenant-wide pending proposals without a site with site_id null', async () => {
    h.mockPrisma.agentProposal.findMany.mockResolvedValue([
      createMockProposal({
        id: 'customer-update',
        action_type: 'customer.update',
        payload_json: { customer_id: 'c-1', changes: { phone: '+43 1' } },
        expires_at: new Date('2099-01-01T00:00:00.000Z'),
      }),
      createMockProposal({
        id: 'refund',
        action_type: 'payment.refund_customer',
        payload_json: {},
        expires_at: new Date('2099-01-02T00:00:00.000Z'),
      }),
    ]);

    const rows = await h.reads.listPendingApprovalTriageCandidates(tenantId, [
      'site-1',
    ]);

    expect(rows.map((row) => [row.entity_id, row.site_id])).toEqual([
      ['customer-update', null],
      ['refund', null],
    ]);
    expect(rows[0]).toMatchObject({
      kind: 'PENDING_APPROVAL',
      allowed_action: 'APPROVE_REJECT',
    });
  });

  it('drops site-bound proposals without a stored site and previews outside authorized sites', async () => {
    h.mockPrisma.agentProposal.findMany.mockResolvedValue([
      createMockProposal({
        id: 'bound-no-site',
        action_type: 'workshop_order.create',
        payload_json: {},
        expires_at: new Date('2099-01-01T00:00:00.000Z'),
      }),
      createMockProposal({
        id: 'tenant-wide-other-site',
        action_type: 'customer.update',
        payload_json: {},
        preview_json: { execution_context: { site_id: 'site-other' } },
        expires_at: new Date('2099-01-01T00:00:00.000Z'),
      }),
    ]);

    const rows = await h.reads.listPendingApprovalTriageCandidates(tenantId, [
      'site-1',
    ]);

    expect(rows).toEqual([]);
  });

  it('returns exactly the decidable proposals for a mixed pending set', async () => {
    const far = new Date('2099-01-01T00:00:00.000Z');
    h.mockPrisma.agentProposal.findMany.mockResolvedValue([
      createMockProposal({
        id: 'order-allowed',
        action_type: 'workshop_order.add_line',
        payload_json: { order_id: 'wo-allowed' },
        expires_at: far,
      }),
      createMockProposal({
        id: 'tenant-wide',
        action_type: 'customer.update',
        payload_json: {},
        expires_at: far,
      }),
      createMockProposal({
        id: 'order-other-site',
        action_type: 'workshop_order.add_line',
        payload_json: { order_id: 'wo-other' },
        expires_at: far,
      }),
      createMockProposal({
        id: 'site-bound-no-site',
        action_type: 'workshop_order.create',
        payload_json: {},
        expires_at: far,
      }),
      createMockProposal({
        id: 'add-line-no-order',
        action_type: 'workshop_order.add_line',
        payload_json: {},
        expires_at: far,
      }),
    ]);
    h.mockPrisma.workshopOrder.findMany.mockResolvedValue([
      { id: 'wo-allowed', site_id: 'site-1' },
    ]);

    const rows = await h.reads.listPendingApprovalTriageCandidates(tenantId, [
      'site-1',
    ]);

    expect(rows.map((row) => row.entity_id).sort()).toEqual([
      'order-allowed',
      'tenant-wide',
    ]);
  });

  it('omits proposals that are no longer pending after a concurrent decision', async () => {
    const stillPending = createMockProposal({
      id: 'still-pending',
      status: AgentProposalStatus.PENDING,
      expires_at: new Date('2099-01-01T00:00:00.000Z'),
      payload_json: { order_id: 'wo-1' },
      action_type: 'workshop_order.add_line',
    });
    h.mockPrisma.agentProposal.findMany.mockResolvedValue([stillPending]);
    h.mockPrisma.workshopOrder.findMany.mockResolvedValue([
      { id: 'wo-1', site_id: 'site-1' },
    ]);

    const rows = await h.reads.listPendingApprovalTriageCandidates(tenantId, [
      'site-1',
    ]);

    expect(rows).toHaveLength(1);
    expect(rows[0].entity_id).toBe('still-pending');
    expect(h.mockPrisma.agentProposal.updateMany).toHaveBeenCalled();
    expect(h.mockPrisma.agentProposal.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: tenantId,
          status: AgentProposalStatus.PENDING,
          expires_at: { gte: expect.any(Date) },
        },
      }),
    );
  });

  it('filters list proposals by explicit ids', async () => {
    h.mockPrisma.agentProposal.findMany.mockResolvedValue([
      createMockProposal({ id: 'p-target' }),
    ]);

    await h.reads.listProposals({ ids: ['p-target', 'p-missing'] });

    expect(h.mockPrisma.agentProposal.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: { in: ['p-target', 'p-missing'] },
        }),
        take: 3,
      }),
    );
  });

  it('loads customer-waiting triage rows in one query per source', async () => {
    h.mockPrisma.workshopTask = {
      findMany: vi.fn().mockResolvedValue([
        {
          id: 'task-1',
          createdAt: new Date('2026-01-03T00:00:00.000Z'),
          workshop_order_id: 'wo-1',
          workshop_order: { site_id: 'site-1' },
        },
      ]),
    };
    h.mockPrisma.workshopEstimateVersion = {
      findMany: vi.fn().mockResolvedValue([]),
    };

    const rows = await h.reads.listCustomerWaitingTriageCandidates(tenantId, [
      'site-1',
    ]);

    expect(h.mockPrisma.workshopTask.findMany).toHaveBeenCalledTimes(1);
    expect(h.mockPrisma.workshopEstimateVersion.findMany).toHaveBeenCalledTimes(
      1,
    );
    expect(rows[0]).toMatchObject({
      kind: 'CUSTOMER_WAITING',
      entity_id: 'task-1',
      reason: 'WORKSHOP_TASK_WAITING_CUSTOMER',
      record_link: '/workshop/orders/wo-1',
    });
    expect(h.mockPrisma.workshopTask.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: WorkshopTaskStatus.WAITING_CUSTOMER,
        }),
      }),
    );
  });

  describe('search and filters (AUT-1246)', () => {
    type FindManyArgs = {
      select?: Record<string, boolean>;
      where: Record<string, unknown>;
    };
    /** Answers the order search's reads by their shape, not by call order. */
    function mockSearchReads(rows: {
      text: unknown[];
      orderBatches: unknown[][];
      page: unknown[];
    }) {
      const batches = [...rows.orderBatches];
      h.mockPrisma.agentProposal.findMany.mockImplementation(
        async (args: FindManyArgs) => {
          if (args.select?.action_type) return []; // subject search scan
          if (args.select?.payload_json) return batches.shift() ?? [];
          if (args.select) return rows.text;
          return rows.page;
        },
      );
    }
    const findManyCalls = (): FindManyArgs[] =>
      h.mockPrisma.agentProposal.findMany.mock.calls.map(
        (call: [FindManyArgs]) => call[0],
      );
    const textSearchWhere = () =>
      findManyCalls().find(
        ({ select }: FindManyArgs) =>
          select && !select.payload_json && !select.action_type,
      )!.where;
    const pageWhere = () =>
      findManyCalls().find(({ select }: FindManyArgs) => !select)!.where;

    it('resolves the search to tenant- and site-scoped orders and filters proposals by them', async () => {
      h.mockPrisma.workshopOrder.findMany
        .mockResolvedValueOnce([{ id: 'wo-1' }])
        .mockResolvedValue([]);
      h.mockPrisma.agentProposal.findMany.mockResolvedValue([]);

      await h.reads.listProposals({ q: 'WO-2026-0001' });

      const orderWhere =
        h.mockPrisma.workshopOrder.findMany.mock.calls[0][0].where;
      expect(orderWhere.tenant_id).toBe(tenantId);
      expect(orderWhere.site_id).toEqual({ in: ['site-1'] });
      expect(orderWhere.OR).toEqual(
        expect.arrayContaining([
          { order_number: { contains: 'WO-2026-0001', mode: 'insensitive' } },
          {
            vehicle: {
              plate: { contains: 'WO-2026-0001', mode: 'insensitive' },
            },
          },
        ]),
      );
      const where = textSearchWhere();
      expect(where.tenant_id).toBe(tenantId);
      expect(where.OR).toEqual(
        expect.arrayContaining([
          { reason: { contains: 'WO-2026-0001', mode: 'insensitive' } },
        ]),
      );
    });

    it('AUT-2800: returns and counts proposals on every matching order, not only the newest 50', async () => {
      const orders = Array.from({ length: 80 }, (_, n) => ({ id: `wo-${n}` }));
      h.mockPrisma.workshopOrder.findMany
        .mockResolvedValueOnce(orders)
        .mockResolvedValue([]);
      const at = (day: number) => new Date(Date.UTC(2026, 0, day));
      const onOldestOrder = createMockProposal({
        id: 'p-oldest',
        createdAt: at(1),
        payload_json: { orderId: 'wo-79' },
      });
      const unrelated = createMockProposal({
        id: 'p-other',
        createdAt: at(2),
        payload_json: { order_id: 'wo-999' },
      });
      const byText = createMockProposal({ id: 'p-text', createdAt: at(3) });
      mockSearchReads({
        text: [byText],
        orderBatches: [[byText, unrelated, onOldestOrder]],
        page: [byText, onOldestOrder],
      });

      const result = await h.reads.listProposals({ q: 'Fleet GmbH' });

      expect(
        h.mockPrisma.workshopOrder.findMany.mock.calls[0][0],
      ).not.toHaveProperty('take');
      expect(pageWhere()).toEqual({
        tenant_id: tenantId,
        id: { in: ['p-text', 'p-oldest'] },
      });
      expect(result.data.map((p) => p.id)).toEqual(['p-text', 'p-oldest']);
      expect(result.total).toBe(2);
      expect(result.next_cursor).toBeNull();
    });

    it('AUT-2800: reads every batch of a long history and continues after the cursor', async () => {
      h.mockPrisma.workshopOrder.findMany
        .mockResolvedValueOnce([{ id: 'wo-1' }])
        .mockResolvedValue([]);
      const row = (n: number, orderId: string) =>
        createMockProposal({
          id: `p-${String(n).padStart(4, '0')}`,
          createdAt: new Date(Date.UTC(2026, 0, 1) + n * 1000),
          payload_json: { order_id: orderId },
        });
      const full = Array.from({ length: 1000 }, (_, n) =>
        row(2000 - n, n === 0 ? 'wo-1' : 'wo-other'),
      );
      const oldest = row(1, 'wo-1');
      mockSearchReads({
        text: [],
        orderBatches: [full, [oldest]],
        page: [oldest],
      });

      const result = await h.reads.listProposals({
        q: 'x',
        limit: 1,
        cursor: encodeProposalCursor(full[0]),
      });

      expect(pageWhere()).toEqual({
        tenant_id: tenantId,
        id: { in: ['p-0001'] },
      });
      expect(result.data.map((p) => p.id)).toEqual(['p-0001']);
      expect(result.next_cursor).toBeNull();
    });

    it('matches a full customer name across first and last name', async () => {
      h.mockPrisma.agentProposal.findMany.mockResolvedValue([]);

      await h.reads.listProposals({ q: 'Max Mustermann' });

      const orderWhere =
        h.mockPrisma.workshopOrder.findMany.mock.calls[0][0].where;
      expect(orderWhere.OR).toEqual(
        expect.arrayContaining([
          {
            customer: {
              AND: [
                {
                  OR: [
                    { first_name: { contains: 'Max', mode: 'insensitive' } },
                    { last_name: { contains: 'Max', mode: 'insensitive' } },
                    { company_name: { contains: 'Max', mode: 'insensitive' } },
                  ],
                },
                {
                  OR: [
                    {
                      first_name: {
                        contains: 'Mustermann',
                        mode: 'insensitive',
                      },
                    },
                    {
                      last_name: {
                        contains: 'Mustermann',
                        mode: 'insensitive',
                      },
                    },
                    {
                      company_name: {
                        contains: 'Mustermann',
                        mode: 'insensitive',
                      },
                    },
                  ],
                },
              ],
            },
          },
        ]),
      );
    });

    it('does not search orders without authorized sites but still matches proposal text', async () => {
      h.mockSiteContext.listAuthorizedSiteIds.mockResolvedValue([]);
      h.mockPrisma.agentProposal.findMany.mockResolvedValue([]);

      await h.reads.listProposals({ q: 'Bremsbelag' });

      expect(h.mockPrisma.workshopOrder.findMany).not.toHaveBeenCalled();
      const where = h.mockPrisma.agentProposal.findMany.mock.lastCall[0].where;
      expect(where.tenant_id).toBe(tenantId);
      expect(where.OR).toEqual(
        expect.arrayContaining([
          {
            payload_json: {
              path: ['description'],
              string_contains: 'Bremsbelag',
            },
          },
        ]),
      );
    });

    it('combines status and created range with the tenant scope', async () => {
      h.mockPrisma.agentProposal.findMany.mockResolvedValue([]);

      await h.reads.listProposals({
        status: AgentProposalStatus.REJECTED,
        created_from: '2026-12-01T00:00:00.000Z',
        created_to: '2026-12-08T00:00:00.000Z',
      });

      expect(h.mockPrisma.agentProposal.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenant_id: tenantId,
            status: AgentProposalStatus.REJECTED,
            createdAt: {
              gte: new Date('2026-12-01T00:00:00.000Z'),
              lt: new Date('2026-12-08T00:00:00.000Z'),
            },
          },
        }),
      );
      expect(h.mockPrisma.workshopOrder.findMany).not.toHaveBeenCalled();
    });

    it('treats the approved filter as approved or executed', async () => {
      h.mockPrisma.agentProposal.findMany.mockResolvedValue([]);

      await h.reads.listProposals({ status: AgentProposalStatus.APPROVED });

      expect(h.mockPrisma.agentProposal.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenant_id: tenantId,
            status: {
              in: [AgentProposalStatus.APPROVED, AgentProposalStatus.EXECUTED],
            },
          },
        }),
      );
    });

    it('returns the rejection reason for rejected proposals', async () => {
      h.mockPrisma.agentProposal.findMany.mockResolvedValue([
        createMockProposal({
          status: AgentProposalStatus.REJECTED,
          reason: 'Kunde lehnt ab',
        }),
      ]);

      const result = await h.reads.listProposals({
        status: AgentProposalStatus.REJECTED,
      });

      expect(result.data[0].reason).toBe('Kunde lehnt ab');
    });
  });

  it('names the successor of expired proposals with one lookup (AUT-2799)', async () => {
    const expired = ['p-1', 'p-2'].map((id) =>
      createMockProposal({ id, status: AgentProposalStatus.EXPIRED }),
    );
    h.mockPrisma.agentProposal.findMany
      .mockResolvedValueOnce(expired)
      .mockResolvedValueOnce([
        {
          id: 'new-1',
          command_id: resubmitCommandId(tenantId, 'p-1'),
          status: AgentProposalStatus.PENDING,
          createdAt: new Date('2026-01-03T00:00:00.000Z'),
        },
      ]);

    const { data } = await h.reads.listProposals({});

    expect(data.map((proposal) => proposal.resubmitted_as)).toEqual([
      { id: 'new-1', status: 'PENDING', created_at: '2026-01-03T00:00:00.000Z' },
      null,
    ]);
    expect(h.mockPrisma.agentProposal.findMany).toHaveBeenCalledTimes(2);
  });
});
