import type { LegacyDocumentDetailDto } from './legacy-document.dto.js';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { LegacyDocumentService } from './legacy-document.service.js';

function build(row: Record<string, unknown> | null, role = 'ADMIN') {
  const tx = {
    legacyDocument: {
      findFirst: jest.fn().mockResolvedValue(row),
      update: jest.fn().mockResolvedValue({}),
    },
  };
  const prisma = {
    legacyDocument: {
      findFirst: jest.fn().mockResolvedValue(row),
      findMany: jest.fn().mockResolvedValue([]),
    },
    $transaction: jest.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const audit = {
    recordTenantMutation: jest.fn().mockResolvedValue(undefined),
  };
  const service = new LegacyDocumentService(
    prisma as never,
    {
      getTenantId: jest.fn().mockResolvedValue('t1'),
      getAuthenticatedUser: jest.fn().mockReturnValue({ userId: 'u1', role }),
    } as never,
    { getPdfStream: jest.fn() } as never,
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
    jest
      .spyOn(service, 'findOne')
      .mockImplementation(jest.fn().mockResolvedValue({}));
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

  it('rejects a legal hold change from a non-admin role', async () => {
    const { service, tx } = build({ legal_hold: false }, 'SALES');
    await expect(
      service.setLegalHold('d1', { legal_hold: true }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.legacyDocument.update).not.toHaveBeenCalled();
  });

  it('does not audit an unchanged hold', async () => {
    const { service, tx, audit } = build({ legal_hold: true });
    jest
      .spyOn(service, 'findOne')
      .mockImplementation(jest.fn().mockResolvedValue({}));
    await service.setLegalHold('d1', { legal_hold: true });
    expect(tx.legacyDocument.update).not.toHaveBeenCalled();
    expect(audit.recordTenantMutation).not.toHaveBeenCalled();
  });
});
