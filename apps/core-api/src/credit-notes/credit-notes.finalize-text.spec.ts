import { beforeAll, describe, expect, it, vi } from 'vitest';
import { CreditNoteStatus } from '@prisma/client';
import { CreditNotesService } from './credit-notes.service.js';

describe('CreditNotesService reason that no PDF font can show', () => {
  const transaction = vi.fn();
  const prisma = {
    creditNote: { findFirst: vi.fn(async () => null) },
    $transaction: transaction,
  };
  const service = new CreditNotesService(
    prisma as never,
    {
      getTenantId: async () => 'tenant-1',
      getAuthenticatedUser: () => ({ userId: 'fb-1', role: 'OWNER' }),
    } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const internals = service as unknown as Record<string, () => unknown>;
  const refused = {
    status: 422,
    response: { code: 'PDF_TEXT_UNSUPPORTED_CHARACTER' },
  };

  beforeAll(() => {
    vi.spyOn(internals, 'loadCreditNote').mockImplementation(async () => ({
      id: 'cn-1',
      site_id: 'site-1',
      status: CreditNoteStatus.DRAFT,
      reason: 'Tausch A → B',
      version: 1,
      items: [],
    }));
    vi
      .spyOn(internals, 'assertCreditWriteAccess')
      .mockImplementation(async () => undefined);
  });

  it('refuses to finalize with 422 before anything is written', async () => {
    await expect(
      service.finalize('cn-1', { idempotencyKey: 'k', expectedVersion: 1 }),
    ).rejects.toMatchObject(refused);
    expect(transaction).not.toHaveBeenCalled();
  });

  it('refuses the same text when a draft is created or saved', async () => {
    await expect(
      service.createFromInvoice('inv-1', { reason: 'A → B' } as never),
    ).rejects.toMatchObject(refused);
    await expect(
      service.updateDraft('cn-1', { reason: 'A → B' } as never),
    ).rejects.toMatchObject(refused);
  });
});
