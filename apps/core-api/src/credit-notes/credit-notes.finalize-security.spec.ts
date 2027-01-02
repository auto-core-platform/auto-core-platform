import { describe, expect, it, vi, type Mock } from 'vitest';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { EInvoiceArchiveReader } from '../e-invoice/e-invoice-archive.reader.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { CreditNotesController } from './credit-notes.controller.js';
import { CreditNotesService } from './credit-notes.service.js';
import type { FinalizeCreditNoteDto } from './dto/credit-note.dto.js';

describe('Credit notes security checks (S21, S34)', () => {
  const dto: FinalizeCreditNoteDto = {
    expectedVersion: 1,
    idempotencyKey: 'idem-key-site-b',
  };

  function makeService(
    role: string,
    prismaOverrides: Record<string, unknown> = {},
  ) {
    const prisma = {
      creditNote: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
      user: {
        findUnique: vi.fn().mockResolvedValue({ id: 'user-db-1' }),
      },
      tenantMember: {
        findFirst: vi.fn().mockResolvedValue({ id: 'member-1' }),
      },
      siteMembership: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
      ...prismaOverrides,
    } as unknown as PrismaService;
    const tenantContext = {
      getTenantId: vi.fn().mockResolvedValue('tenant-1'),
      getAuthenticatedUser: vi.fn().mockReturnValue({
        userId: 'user-1',
        tenantId: 'tenant-1',
        role,
      }),
    } as unknown as TenantContextService;
    const service = new CreditNotesService(
      prisma,
      tenantContext,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    return { service, prisma };
  }

  it('S21: rejects an unauthorized role before querying idempotency keys', async () => {
    const { service, prisma } = makeService('SALES');

    await expect(service.finalize('cn-1', dto)).rejects.toThrow(
      ForbiddenException,
    );
    expect(prisma.creditNote.findFirst).not.toHaveBeenCalled();
  });

  it('S21: rejects finalizing a missing or foreign-site credit note before idempotency replay', async () => {
    const findFirst = vi.fn().mockImplementation(async (args) => {
      if (args.where.id === 'cn-site-b') {
        return {
          id: 'cn-site-b',
          tenant_id: 'tenant-1',
          site_id: 'site-b',
          status: 'DRAFT',
          version: 1,
          items: [],
        };
      }
      return null;
    });
    const { service, prisma } = makeService('ACCOUNTING', {
      creditNote: { findFirst },
      siteMembership: { findFirst: vi.fn().mockResolvedValue(null) },
    });

    await expect(service.finalize('cn-missing', dto)).rejects.toThrow(
      NotFoundException,
    );
    await expect(service.finalize('cn-site-b', dto)).rejects.toThrow(
      ForbiddenException,
    );

    const idemCalls = (
      prisma.creditNote.findFirst as Mock
    ).mock.calls.filter(([args]) => Boolean(args.where.idempotency_key));
    expect(idemCalls).toHaveLength(0);
  });

  it('S21: rejects idempotency key collision belonging to an unauthorized site with 403 instead of 409', async () => {
    const findFirst = vi.fn().mockImplementation(async (args) => {
      if (args.where.id === 'cn-site-a') {
        return {
          id: 'cn-site-a',
          tenant_id: 'tenant-1',
          site_id: 'site-a',
          status: 'DRAFT',
          version: 1,
          items: [],
        };
      }
      if (args.where.idempotency_key === dto.idempotencyKey) {
        return {
          id: 'cn-site-b',
          tenant_id: 'tenant-1',
          site_id: 'site-b',
          status: 'FINALIZED',
          items: [],
        };
      }
      return null;
    });
    const siteMembershipFindFirst = vi
      .fn()
      .mockImplementation(async (args) =>
        args.where.site_id === 'site-a' ? { id: 'sm-1' } : null,
      );
    const { service } = makeService('ACCOUNTING', {
      creditNote: { findFirst },
      siteMembership: { findFirst: siteMembershipFindFirst },
    });

    await expect(service.finalize('cn-site-a', dto)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('S34: blocks DEMO role in CreditNotesController.getPdf before calling eInvoiceArchive.legalPdf', async () => {
    const legalPdf = vi.fn().mockResolvedValue({
      filename: 'cn.pdf',
      contentType: 'application/pdf',
      contentLength: 4,
      stream: null,
    });
    const tenantContext = {
      getAuthenticatedUser: vi.fn().mockReturnValue({
        userId: 'demo-1',
        tenantId: 'tenant-1',
        role: 'DEMO',
      }),
    } as unknown as TenantContextService;
    const controller = new CreditNotesController(
      {} as never,
      {} as never,
      {} as never,
      { legalPdf } as unknown as EInvoiceArchiveReader,
      tenantContext,
    );

    await expect(controller.getPdf('cn-1')).rejects.toThrow(ForbiddenException);
    expect(legalPdf).not.toHaveBeenCalled();
  });
});
