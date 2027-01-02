import { describe, expect, it, vi } from 'vitest';
import type { LegacyDocumentDetailDto } from './legacy-document.dto.js';
import { NotFoundException } from '@nestjs/common';
import { LegacyDocumentService } from './legacy-document.service.js';

function build(row: Record<string, unknown> | null, role = 'ADMIN') {
  const tx = {
    legacyDocument: {
      findFirst: vi.fn().mockResolvedValue(row),
      update: vi.fn().mockResolvedValue({}),
    },
  };
  const prisma = {
    legacyDocument: {
      findFirst: vi.fn().mockResolvedValue(row),
      findMany: vi.fn().mockResolvedValue([]),
    },
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const audit = {
    recordTenantMutation: vi.fn().mockResolvedValue(undefined),
  };
  const service = new LegacyDocumentService(
    prisma as never,
    {
      getTenantId: vi.fn().mockResolvedValue('t1'),
      getAuthenticatedUser: vi.fn().mockReturnValue({ userId: 'u1', role }),
    } as never,
    { getPdfStream: vi.fn() } as never,
    audit as never,
  );
  return { service, prisma, tx, audit };
}

describe('LegacyDocumentService', () => {
  it('scopes the list to the tenant and vehicle', async () => {
    const { service, prisma } = build(null);
    await service.list({ vehicle_id: 'v1' });
    expect(prisma.legacyDocument.findMany.mock.calls[0][0].where).toMatchObject(
      {
        tenant_id: 't1',
        vehicle_id: 'v1',
      },
    );
  });

  it('keeps the customer filter on paged requests', async () => {
    const { service, prisma } = build(null);
    const cursor = Buffer.from(
      JSON.stringify({
        d: '2020-01-01',
        i: '00000000-0000-4000-8000-000000000009',
      }),
    ).toString('base64url');
    await service.list({ customer_id: 'c1', cursor });
    const where = prisma.legacyDocument.findMany.mock.calls[0][0].where;
    expect(where.AND).toEqual([
      {
        OR: [{ customer_id: 'c1' }, { bill_to_customer_id: 'c1' }],
      },
      {
        OR: [
          { doc_date: { lt: new Date('2020-01-01T00:00:00.000Z') } },
          {
            doc_date: new Date('2020-01-01T00:00:00.000Z'),
            id: { lt: '00000000-0000-4000-8000-000000000009' },
          },
        ],
      },
    ]);
  });

  it.each([
    { d: 'x', i: 'y' },
    { d: '2020-13-45', i: '00000000-0000-4000-8000-000000000009' },
    { d: '2020-01-01', i: 'not-a-uuid' },
  ])('ignores a malformed cursor %j instead of failing', async (payload) => {
    const { service, prisma } = build(null);
    const cursor = Buffer.from(JSON.stringify(payload)).toString('base64url');
    await service.list({ vehicle_id: 'v1', cursor });
    expect(prisma.legacyDocument.findMany.mock.calls[0][0].where.AND).toEqual([
      {},
      {},
    ]);
  });

  it('404s for an unknown document and for a missing PDF', async () => {
    const { service } = build(null);
    await expect(service.findOne('x')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.getPdf('x')).rejects.toBeInstanceOf(NotFoundException);
    const withoutPdf = build({ doc_no: 'A', file_ref: null });
    await expect(withoutPdf.service.getPdf('x')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('audits a legal hold toggle and only writes the hold flag', async () => {
    const { service, tx, audit } = build({ legal_hold: false });
    vi
      .spyOn(service, 'findOne')
      .mockImplementation(vi.fn().mockResolvedValue({}));
    await service.setLegalHold('d1', { legal_hold: true, reason: 'audit' });
    expect(tx.legacyDocument.update).toHaveBeenCalledWith({
      where: { id: 'd1' },
      data: { legal_hold: true },
    });
    expect(audit.recordTenantMutation.mock.calls[0][0]).toMatchObject({
      entityType: 'LegacyDocument',
      before: { legal_hold: false },
      after: { legal_hold: true, reason: 'audit' },
    });
  });

  it('does not audit an unchanged hold', async () => {
    const { service, tx, audit } = build({ legal_hold: true });
    vi
      .spyOn(service, 'findOne')
      .mockImplementation(vi.fn().mockResolvedValue({}));
    await service.setLegalHold('d1', { legal_hold: true });
    expect(tx.legacyDocument.update).not.toHaveBeenCalled();
    expect(audit.recordTenantMutation).not.toHaveBeenCalled();
  });
});
