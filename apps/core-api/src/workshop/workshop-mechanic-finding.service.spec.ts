import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { WorkshopMechanicFindingService } from './workshop-mechanic-finding.service.js';

const ORDER_ID = '11111111-1111-4111-8111-111111111111';
const TASK_ID = '22222222-2222-4222-8222-222222222222';

function build(proposals: unknown[], orderFound = true, role = 'OWNER') {
  const prisma = {
    workshopOrder: {
      findFirst: jest.fn().mockResolvedValue(orderFound ? { id: ORDER_ID } : null),
    },
    agentProposal: { findMany: jest.fn().mockResolvedValue(proposals) },
    workshopMedia: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const service = new WorkshopMechanicFindingService(
    prisma as never,
    {
      getTenantId: jest.fn().mockResolvedValue('tenant-1'),
      getAuthenticatedUser: jest.fn().mockReturnValue({ role }),
    } as never,
    { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
    { generateSignedReadUrl: jest.fn() } as never,
  );
  return service;
}

const proposal = (finding: Record<string, unknown>) => ({
  id: 'p1',
  trace_id: 't1',
  status: 'PENDING',
  createdAt: new Date('2026-10-04T12:00:00.000Z'),
  payload_json: {
    workshop_order_id: ORDER_ID,
    workshop_task_id: TASK_ID,
    finding: { text: 'Radlager hat Spiel', media: [], ...finding },
  },
});

describe('WorkshopMechanicFindingService proposed lines', () => {
  it('returns the proposed lines of the finding', async () => {
    const lines = [
      { type: 'PART', item_no: 'RL-1', description: 'Radlager', quantity: 1, unit_price_cents: 8900 },
      { type: 'LABOR', item_no: 'AW', description: 'Einbau', quantity: 1.5, unit_price_cents: 12800 },
    ];
    const result = await build([proposal({ proposed_line_items: lines })]).listForOrder(ORDER_ID);
    expect(result.data[0].proposed_line_items).toEqual(
      lines.map((line) => ({ ...line, labor_operation_id: null })),
    );
  });

  it('returns an empty list and skips malformed lines', async () => {
    const result = await build([
      proposal({ proposed_line_items: [{ type: 'PART', item_no: 'x' }, 'junk'] }),
    ]).listForOrder(ORDER_ID);
    expect(result.data[0].proposed_line_items).toEqual([]);
  });

  it('rejects an unknown order', async () => {
    await expect(build([], false).listForOrder(ORDER_ID)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects roles without estimate access with 403', async () => {
    await expect(build([], true, 'MECHANIC').listForOrder(ORDER_ID)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});

const mediaRow = (id: string) => ({
  id,
  workshop_task_id: TASK_ID,
  caption: null,
  mime_type: 'image/jpeg',
  storage_bucket: 'bucket',
  storage_key: `key/${id}`,
});

function buildWithMedia(role = 'OWNER', orderFound = true) {
  const prisma = {
    workshopOrder: {
      findFirst: jest.fn().mockResolvedValue(orderFound ? { id: ORDER_ID } : null),
    },
    agentProposal: {
      findMany: jest
        .fn()
        // the listed findings, then the not-rejected proposals that decide "sent"
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ payload_json: { finding: { media: [{ id: 'm-sent' }] } } }]),
    },
    workshopMedia: {
      findMany: jest.fn().mockResolvedValue([mediaRow('m-sent'), mediaRow('m-open')]),
    },
  };
  const service = new WorkshopMechanicFindingService(
    prisma as never,
    {
      getTenantId: jest.fn().mockResolvedValue('tenant-1'),
      getAuthenticatedUser: jest.fn().mockReturnValue({ role }),
    } as never,
    { getSiteId: jest.fn().mockResolvedValue('site-1') } as never,
    {
      generateSignedReadUrl: jest.fn((_bucket: string, key: string) =>
        Promise.resolve(`https://storage.test/${key}`),
      ),
    } as never,
  );
  return { service, prisma };
}

describe('WorkshopMechanicFindingService job media (AUT-4463)', () => {
  it('lists every task photo of the order and marks the ones not sent as a finding', async () => {
    const { service, prisma } = buildWithMedia();
    const result = await service.listForOrder(ORDER_ID);
    expect(result.job_media.map((m) => [m.id, m.sent_as_finding, m.read_url])).toEqual([
      ['m-sent', true, 'https://storage.test/key/m-sent'],
      ['m-open', false, 'https://storage.test/key/m-open'],
    ]);
    expect(prisma.workshopOrder.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: ORDER_ID, tenant_id: 'tenant-1', site_id: 'site-1' },
      }),
    );
    expect(prisma.workshopMedia.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          workshop_order_id: ORDER_ID,
          workshop_task_id: { not: null },
        }),
      }),
    );
  });

  it('returns an empty list for an order without photos', async () => {
    const result = await build([]).listForOrder(ORDER_ID);
    expect(result.job_media).toEqual([]);
  });

  it.each(['TECH', 'FINANCE', 'USER'])('refuses the %s role before reading any photo', async (role) => {
    const { service, prisma } = buildWithMedia(role);
    await expect(service.listForOrder(ORDER_ID)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.workshopMedia.findMany).not.toHaveBeenCalled();
  });

  it('answers 404 for an order of another company or site and reads no photo', async () => {
    const { service, prisma } = buildWithMedia('OWNER', false);
    await expect(service.listForOrder(ORDER_ID)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.workshopMedia.findMany).not.toHaveBeenCalled();
  });
});
