import { describe, expect, it, jest } from '@jest/globals';
import { withLateDocumentActor } from './purchase-invoice-late-document.js';

function prismaWith(entry: object | null) {
  return {
    auditLog: {
      findFirst: jest
        .fn<(args: object) => Promise<object | null>>()
        .mockResolvedValue(entry),
    },
    user: {
      findFirst: jest
        .fn<(args: object) => Promise<object | null>>()
        .mockResolvedValue({
          firstName: 'Erika',
          lastName: 'Muster',
          employees: [],
        }),
    },
  };
}

const posted = { id: 'inv-1', status: 'POSTED', document: { filename: 'a' } };

describe('late purchase bill document (AUT-3266)', () => {
  it('WHEN a document was handed in after posting THEN the person is named, tenant-scoped', async () => {
    const prisma = prismaWith({ actor_user_id: 'u-1' });
    await expect(
      withLateDocumentActor(prisma as never, 't-1', posted),
    ).resolves.toMatchObject({
      document: { addedAfterPosting: true, addedBy: 'Erika Muster' },
    });
    expect(prisma.auditLog.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: 't-1' }),
      }),
    );
  });

  it('leaves a document attached on the draft unmarked', async () => {
    await expect(
      withLateDocumentActor(prismaWith(null) as never, 't-1', posted),
    ).resolves.toBe(posted);
  });

  it.each([
    { ...posted, document: null },
    { ...posted, status: 'DRAFT' },
  ])('reads no history without a posted document', async (invoice) => {
    const prisma = prismaWith(null);
    await withLateDocumentActor(prisma as never, 't-1', invoice);
    expect(prisma.auditLog.findFirst).not.toHaveBeenCalled();
  });
});
