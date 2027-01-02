import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SiteContextService } from '../site/site-context.service.js';
import {
  AgentActionLogSubjectService,
  readActionSubjectIds,
} from './agent-action-log-subject.service.js';
import type { AgentActionLogResponseDto } from './dto/index.js';

const row = (
  patch: Partial<AgentActionLogResponseDto>,
): AgentActionLogResponseDto =>
  ({
    id: 'log-1',
    traceId: 'trace-1',
    actionType: 'noop',
    ...patch,
  }) as AgentActionLogResponseDto;

describe('readActionSubjectIds', () => {
  it('reads ids from arguments, proposal payload, entity and created record', () => {
    expect(
      readActionSubjectIds(
        row({ inputSummary: { args: { workshop_order_id: 'o1' } } }),
        undefined,
      ),
    ).toEqual({ orderId: 'o1', customerId: null, vehicleId: null });
    expect(
      readActionSubjectIds(row({}), { customer_id: 'c1', vehicle_id: 'v1' }),
    ).toEqual({ orderId: null, customerId: 'c1', vehicleId: 'v1' });
    expect(
      readActionSubjectIds(
        row({ entityType: 'Customer', entityId: 'c2' }),
        null,
      ).customerId,
    ).toBe('c2');
    expect(
      readActionSubjectIds(
        row({
          actionType: 'workshop_order.create',
          resultSummary: { entityId: 'o3' },
        }),
        null,
      ).orderId,
    ).toBe('o3');
  });
});

describe('AgentActionLogSubjectService', () => {
  const prisma = {
    agentProposal: { findMany: vi.fn() },
    workshopOrder: { findMany: vi.fn() },
    customer: { findMany: vi.fn() },
    vehicle: { findMany: vi.fn() },
  };
  const service = new AgentActionLogSubjectService(
    prisma as unknown as PrismaService,
    { getTenantId: () => Promise.resolve('tenant-1') } as TenantContextService,
    {
      listAuthorizedSiteIds: () => Promise.resolve(['site-1']),
    } as unknown as SiteContextService,
  );

  beforeEach(() => {
    vi.resetAllMocks();
    prisma.agentProposal.findMany.mockResolvedValue([]);
  });

  it('names order, customer and vehicle of a decision row from its proposal', async () => {
    prisma.agentProposal.findMany.mockResolvedValue([
      { trace_id: 'trace-1', payload_json: { order_id: 'o1' } },
    ]);
    prisma.workshopOrder.findMany.mockResolvedValue([
      {
        id: 'o1',
        order_number: 'WO-1',
        customer_id: 'c1',
        vehicle_id: 'v1',
      },
    ]);
    prisma.customer.findMany.mockResolvedValue([
      { id: 'c1', type: 'PRIVATE', first_name: 'Max', last_name: 'Muster' },
    ]);
    prisma.vehicle.findMany.mockResolvedValue([
      { id: 'v1', make: 'VW', model: 'Golf', plate: null },
    ]);

    const [result] = await service.attach([row({})]);

    expect(result.subject).toEqual({
      order: { id: 'o1', label: 'WO-1' },
      customer: { id: 'c1', label: 'Max Muster' },
      vehicle: { id: 'v1', label: 'VW Golf' },
    });
    expect(prisma.workshopOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          id: { in: ['o1'] },
          site_id: { in: ['site-1'] },
        },
      }),
    );
  });

  it('leaves a row without known records without a subject', async () => {
    const [result] = await service.attach([row({})]);
    expect(result.subject).toBeNull();
    expect(prisma.customer.findMany).not.toHaveBeenCalled();
  });

  it('returns an empty page without querying', async () => {
    await expect(service.attach([])).resolves.toEqual([]);
    expect(prisma.agentProposal.findMany).not.toHaveBeenCalled();
  });
});
