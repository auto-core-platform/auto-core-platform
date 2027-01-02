import { describe, expect, it, vi } from 'vitest';
import { claimDraftRevision } from './purchase-invoice-draft-conflict.js';

/** A bill that could not be claimed, in the given status. */
function refusedClient(status: string) {
  const findChange = vi.fn<(args: unknown) => Promise<null>>();
  findChange.mockResolvedValue(null);
  const tx = {
    purchaseInvoice: {
      updateMany: vi.fn(() => Promise.resolve({ count: 0 })),
      findFirst: vi.fn(() => Promise.resolve({ status })),
    },
    auditLog: { findFirst: findChange },
    tenantMember: { findMany: vi.fn() },
  };
  return {
    claim: () =>
      claimDraftRevision(
        tx as unknown as Parameters<typeof claimDraftRevision>[0],
        'tenant-1',
        'bill-1',
        0,
      ),
    findChange,
  };
}

describe('claimDraftRevision', () => {
  it.each([
    ['CANCELLED', 'PURCHASE_INVOICE_STALE', 'status'],
    ['DRAFT', 'PURCHASE_INVOICE_STALE', 'draft_revision'],
    ['POSTED', 'PURCHASE_INVOICE_ALREADY_POSTED', 'status'],
  ])(
    'WHEN the bill is %s THEN %s names the change of %s',
    async (status, code, field) => {
      const { claim, findChange } = refusedClient(status);

      await expect(claim()).rejects.toMatchObject({ response: { code } });

      expect(findChange).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: 'tenant-1',
            changed_fields: { array_contains: [field] },
          }),
        }),
      );
    },
  );
});
