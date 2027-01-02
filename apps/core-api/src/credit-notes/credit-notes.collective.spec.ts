import { describe, expect, it, vi } from 'vitest';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  collectiveLine,
  prepareCollective,
} from '../invoices/collective/collective-invoice.spec.support.js';
import { hashCreditNoteFinalizeRequest } from './credit-note-request-hash.js';
import { CreditNoteReversalService } from './credit-note-reversal.service.js';
import { CreditNotesService } from './credit-notes.service.js';

const d = (value: string | number) => new Prisma.Decimal(value);

const deadlock = () =>
  new Prisma.PrismaClientKnownRequestError('deadlock detected', {
    code: 'P2034',
    clientVersion: '7.0.0',
  });

const dto = { expectedVersion: 1, idempotencyKey: 'key-1' };

const draft = {
  id: 'note-1',
  tenant_id: 'tenant-1',
  site_id: 'site-1',
  legal_entity_id: 'entity-1',
  original_invoice_id: 'invoice-1',
  original_invoice: { id: 'invoice-1', tenant_id: 'tenant-1', origin: null },
  status: 'DRAFT',
  reason: 'Wrong recipient',
  version: 1,
  items: [],
};

const stored = {
  ...draft,
  status: 'FINALIZED',
  request_hash: hashCreditNoteFinalizeRequest(dto),
  pdf_storage_key: null as string | null,
};

/** `$transaction` stands for the whole issue or reversal; collective-invoice.e2e-spec.ts covers its body. */
function setup() {
  const prisma = {
    $transaction: vi.fn().mockResolvedValue(stored),
    creditNote: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
    },
    site: {
      findFirst: vi.fn().mockResolvedValue({ timezone: 'Europe/Vienna' }),
    },
    user: { findUnique: vi.fn().mockResolvedValue({ id: 'user-1' }) },
    tenantMember: {
      findFirst: vi.fn().mockResolvedValue({ id: 'member-1' }),
    },
    siteMembership: {
      findFirst: vi.fn().mockResolvedValue({ id: 'site-member-1' }),
    },
  };
  const tenantContext = {
    getTenantId: async () => 'tenant-1',
    getAuthenticatedUser: () => ({ userId: 'firebase-1', role: 'OWNER' }),
  };
  const requestPdf = vi.fn().mockResolvedValue(undefined);
  const service = new CreditNotesService(
    prisma as never,
    tenantContext as never,
    {} as never,
    { requestGenerationAfterFinalize: requestPdf } as never,
    {} as never,
    {
      run: (_prepare: unknown, commit: (preflight: null) => unknown) =>
        commit(null),
    } as never,
  );
  Object.assign(service, {
    loadCreditNote: async () => draft,
    loadOriginalInvoice: async () => ({ snapshot: null }),
    loadPriorCredits: async () => [],
    serializeCreditNote: ({ id }: { id: string }) => ({ id }),
  });
  return { prisma, tenantContext, requestPdf, service };
}

describe('CreditNotesService.finalize with a key (AUT-4541)', () => {
  it('issues once and asks for the PDF', async () => {
    const { prisma, requestPdf, service } = setup();
    await expect(service.finalize('note-1', dto)).resolves.toEqual({
      id: 'note-1',
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(requestPdf).toHaveBeenCalledWith('note-1');
  });

  it('answers with the stored note when another request with the key was first', async () => {
    const { prisma, service } = setup();
    prisma.$transaction.mockRejectedValue(
      new ConflictException('transitioned'),
    );
    prisma.creditNote.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValue(stored);

    await expect(service.finalize('note-1', dto)).resolves.toEqual({
      id: 'note-1',
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('gives the original refusal when nothing is stored under the key', async () => {
    const { prisma, requestPdf, service } = setup();
    const refusal = new ConflictException('transitioned');
    prisma.$transaction.mockRejectedValue(refusal);

    await expect(service.finalize('note-1', dto)).rejects.toBe(refusal);
    expect(prisma.creditNote.findFirst).toHaveBeenCalledTimes(2);
    expect(requestPdf).not.toHaveBeenCalled();
  });

  it.each([
    ['asks for a PDF that is missing', null, 1],
    ['does not ask for a PDF that is stored', 'credit-notes/1.pdf', 0],
  ])('a repeated key %s', async (_name, pdf_storage_key, requests) => {
    const { prisma, requestPdf, service } = setup();
    prisma.creditNote.findFirst.mockResolvedValue({
      ...stored,
      pdf_storage_key,
    });

    await service.finalize('note-1', dto);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(requestPdf).toHaveBeenCalledTimes(requests);
  });

  it('does not answer a repeated key without access to the site (AUT-4924)', async () => {
    const { prisma, requestPdf, service } = setup();
    prisma.creditNote.findFirst.mockResolvedValue(stored);
    prisma.siteMembership.findFirst.mockResolvedValue(null);

    await expect(service.finalize('note-1', dto)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.creditNote.findFirst).not.toHaveBeenCalled();
    expect(requestPdf).not.toHaveBeenCalled();
  });

  it('repeats after a deadlock and answers with its own code after three', async () => {
    const { prisma, service } = setup();
    prisma.$transaction.mockRejectedValueOnce(deadlock());
    await expect(service.finalize('note-1', dto)).resolves.toEqual({
      id: 'note-1',
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);

    prisma.$transaction.mockClear();
    prisma.$transaction.mockRejectedValue(deadlock());
    await expect(service.finalize('note-1', dto)).rejects.toMatchObject({
      response: { code: 'CREDIT_NOTE_CONCURRENT' },
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(3);
  });
});

describe('CreditNoteReversalService.reverse (AUT-4541)', () => {
  it('repeats after a deadlock and answers with its own code after three', async () => {
    const { prisma, tenantContext } = setup();
    prisma.creditNote.findFirst.mockResolvedValue(stored);
    const findOne = vi.fn().mockResolvedValue({ id: 'note-1' });
    const service = new CreditNoteReversalService(
      prisma as never,
      tenantContext as never,
      {} as never,
      { findOne } as never,
    );
    prisma.$transaction.mockRejectedValueOnce(deadlock());
    await expect(
      service.reverse('note-1', { expectedVersion: 1 }),
    ).resolves.toEqual({ id: 'note-1' });
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);

    prisma.$transaction.mockRejectedValue(deadlock());
    await expect(
      service.reverse('note-1', { expectedVersion: 1 }),
    ).rejects.toMatchObject({ response: { code: 'CREDIT_NOTE_CONCURRENT' } });
  });
});

describe('coverage of a collective invoice (AUT-4541)', () => {
  it('shows what is left after goods came back', async () => {
    const { snapshot } = await prepareCollective({
      lines: [
        collectiveLine('filters', '1', '50.00', {
          quantity: d(4),
          unitPrice: d('12.50'),
        }),
        collectiveLine('battery', '1', '120.00'),
      ],
    });
    const { service } = setup();
    const credited = [
      {
        originalItemId: 'battery',
        quantity: d(1),
        net: d('120.00'),
        tax: d('24.00'),
        gross: d('144.00'),
      },
    ];
    Object.assign(service, {
      loadOriginalInvoice: async () => ({
        id: 'invoice-1',
        site_id: 'site-1',
        snapshot,
      }),
      loadPriorCredits: async () => credited,
    });

    await expect(service.listForInvoice('invoice-1')).resolves.toMatchObject({
      coverageStatus: 'PARTIALLY_CREDITED',
      remainingLines: [
        { originalItemId: 'filters', remainingGross: '60.00' },
        { originalItemId: 'battery', remainingGross: '0.00' },
      ],
    });
  });
});
