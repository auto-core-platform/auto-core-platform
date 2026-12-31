import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CreditNoteRequestStatus, Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { assertSiteReadAccess } from '../site/site.authorization.js';
import {
  calendarDateInTimeZone,
  resolveSiteTimeZone,
} from '../sales/helpers/invoice-number.helpers.js';
import {
  assertCreditNoteReadAccess,
  assertCreditNoteWriteRole,
} from './credit-note-read-access.js';
import { CreditNotesService } from './credit-notes.service.js';
import type { CreditNotePartialLineDto } from './dto/credit-note.dto.js';
import type { CreditNoteRequestResponseDto } from './dto/credit-note-request-response.dto.js';
import type { CreateCreditNoteRequestDto } from './dto/credit-note-request.dto.js';

const OPEN_LIST_LIMIT = 100;

type StoredLine = CreditNotePartialLineDto & { description: string };

const REQUEST_INCLUDE = {
  invoice: {
    select: {
      invoice_number: true,
      tax_mode: true,
      customer: {
        select: {
          type: true,
          company_name: true,
          first_name: true,
          last_name: true,
        },
      },
    },
  },
  requested_by: { select: { firstName: true, lastName: true, email: true } },
  credit_note: { select: { status: true, credit_number: true } },
} satisfies Prisma.CreditNoteRequestInclude;

type RequestRow = Prisma.CreditNoteRequestGetPayload<{
  include: typeof REQUEST_INCLUDE;
}>;

function customerName(
  customer: RequestRow['invoice']['customer'],
): string | null {
  const person = `${customer.first_name ?? ''} ${customer.last_name ?? ''}`;
  const company = customer.type === 'COMPANY' ? customer.company_name : null;
  return (company ?? person.trim()) || null;
}

function userName(user: RequestRow['requested_by']): string | null {
  if (!user) return null;
  return (
    [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email
  );
}

function toResponse(row: RequestRow): CreditNoteRequestResponseDto {
  const lines = (row.lines as StoredLine[] | null) ?? [];
  return {
    id: row.id,
    invoiceId: row.invoice_id,
    invoiceNumber: row.invoice.invoice_number,
    customerName: customerName(row.invoice.customer),
    status: row.status,
    mode: row.mode as CreditNoteRequestResponseDto['mode'],
    reason: row.reason,
    amountsAreGross: row.invoice.tax_mode === 'MARGIN_SCHEME',
    lines: lines.map((line) => ({
      description: line.description,
      quantity: line.quantity ?? null,
      netAmount: line.netAmount ?? null,
    })),
    totalGross: row.total_gross.toFixed(2),
    requestedByName: userName(row.requested_by),
    requestedAt: row.createdAt.toISOString(),
    rejectionReason: row.rejection_reason,
    creditNoteId: row.credit_note_id,
    creditNoteStatus: row.credit_note?.status ?? null,
    creditNumber: row.credit_note?.credit_number ?? null,
  };
}

function requestNotOpen(): ConflictException {
  return new ConflictException({
    code: 'CREDIT_NOTE_REQUEST_NOT_OPEN',
    message: 'This credit note request has already been decided.',
  });
}

/**
 * AUT-2952: credit note requests. A request is no document: it has no number and no effect on
 * open items. Deciding it is reserved for the credit-note write roles (ADR-0047).
 */
@Injectable()
export class CreditNoteRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly creditNotes: CreditNotesService,
  ) {}

  async create(invoiceId: string, dto: CreateCreditNoteRequestDto) {
    const tenantId = await this.tenantContext.getTenantId();
    const reason = dto.reason.trim();
    if (!reason) {
      throw new BadRequestException({
        code: 'CREDIT_NOTE_REASON_REQUIRED',
        message: 'A credit note requires a reason.',
      });
    }
    // Site access comes first, so a foreign site gets 403 and not a business error.
    const target = await this.prisma.invoice.findFirst({
      where: { id: invoiceId, tenant_id: tenantId },
      select: { site_id: true },
    });
    if (target?.site_id) await this.assertSite(tenantId, target.site_id);
    const { invoice, totals } = await this.creditNotes.previewDraft(
      tenantId,
      invoiceId,
      dto,
    );
    const descriptions = new Map(
      invoice.items.map((item) => [item.id, item.description]),
    );
    const lines: StoredLine[] | null =
      dto.mode === 'PARTIAL'
        ? (dto.lines ?? []).map((line) => ({
            originalItemId: line.originalItemId,
            quantity: line.quantity,
            netAmount: line.netAmount,
            description: descriptions.get(line.originalItemId) ?? '',
          }))
        : null;

    const row = await this.prisma.creditNoteRequest.create({
      data: {
        tenant_id: tenantId,
        invoice_id: invoice.id,
        site_id: invoice.site_id!,
        mode: dto.mode,
        reason,
        lines: lines
          ? (lines as unknown as Prisma.InputJsonValue)
          : Prisma.DbNull,
        total_gross: totals.gross,
        requested_by_user_id: await this.currentUserId(),
      },
      include: REQUEST_INCLUDE,
    });
    return toResponse(row);
  }

  async listOpen() {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    await assertCreditNoteReadAccess(
      this.prisma,
      this.tenantContext,
      tenantId,
      siteId,
    );
    const where = {
      tenant_id: tenantId,
      site_id: siteId,
      status: CreditNoteRequestStatus.OPEN,
    };
    const [rows, total] = await Promise.all([
      this.prisma.creditNoteRequest.findMany({
        where,
        include: REQUEST_INCLUDE,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: OPEN_LIST_LIMIT,
      }),
      this.prisma.creditNoteRequest.count({ where }),
    ]);
    return { data: rows.map(toResponse), total };
  }

  /** All requests of one invoice; the caller has passed the invoice's credit-note read gate. */
  async listForInvoice(invoiceId: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const rows = await this.prisma.creditNoteRequest.findMany({
      where: { tenant_id: tenantId, invoice_id: invoiceId },
      include: REQUEST_INCLUDE,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return rows.map(toResponse);
  }

  /** Creates the draft from the request's reason and positions, dated today at the site. */
  async convert(requestId: string) {
    const { tenantId, request } = await this.loadDecidable(requestId);
    const timeZone = await resolveSiteTimeZone(
      this.prisma,
      tenantId,
      request.site_id,
    );
    const lines = (request.lines as StoredLine[] | null)?.map(
      ({ originalItemId, quantity, netAmount }) => ({
        originalItemId,
        quantity,
        netAmount,
      }),
    );
    const decidedBy = await this.currentUserId();
    return this.creditNotes.createFromInvoice(
      request.invoice_id,
      {
        date: calendarDateInTimeZone(new Date(), timeZone),
        reason: request.reason,
        mode: request.mode as CreateCreditNoteRequestDto['mode'],
        lines,
        // Only who may write credit notes decides that an invoice was wrong (AUT-4541).
        billingError: false,
      },
      (tx, creditNoteId) =>
        this.decide(tx, tenantId, requestId, {
          status: CreditNoteRequestStatus.CONVERTED,
          credit_note_id: creditNoteId,
          decided_by_user_id: decidedBy,
        }),
    );
  }

  async reject(requestId: string, reason: string) {
    const { tenantId } = await this.loadDecidable(requestId);
    await this.decide(this.prisma, tenantId, requestId, {
      status: CreditNoteRequestStatus.REJECTED,
      rejection_reason: reason.trim(),
      decided_by_user_id: await this.currentUserId(),
    });
    const row = await this.prisma.creditNoteRequest.findFirstOrThrow({
      where: { id: requestId, tenant_id: tenantId },
      include: REQUEST_INCLUDE,
    });
    return toResponse(row);
  }

  private async loadDecidable(requestId: string) {
    assertCreditNoteWriteRole(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const request = await this.prisma.creditNoteRequest.findFirst({
      where: { id: requestId, tenant_id: tenantId },
    });
    if (!request) {
      throw new NotFoundException({
        code: 'CREDIT_NOTE_REQUEST_NOT_FOUND',
        message: 'Credit note request not found.',
      });
    }
    await this.assertSite(tenantId, request.site_id);
    if (request.status !== CreditNoteRequestStatus.OPEN) {
      throw requestNotOpen();
    }
    return { tenantId, request };
  }

  /** Conditional on OPEN, so two simultaneous decisions cannot both win. */
  private async decide(
    db: Prisma.TransactionClient,
    tenantId: string,
    requestId: string,
    data: Prisma.CreditNoteRequestUncheckedUpdateManyInput,
  ): Promise<void> {
    const result = await db.creditNoteRequest.updateMany({
      where: {
        id: requestId,
        tenant_id: tenantId,
        status: CreditNoteRequestStatus.OPEN,
      },
      data: { ...data, decided_at: new Date() },
    });
    if (result.count === 0) {
      throw requestNotOpen();
    }
  }

  private async assertSite(tenantId: string, siteId: string): Promise<void> {
    await assertSiteReadAccess(
      this.prisma,
      this.tenantContext,
      tenantId,
      siteId,
    );
  }

  private async currentUserId(): Promise<string | null> {
    const firebaseUid = this.tenantContext.getAuthenticatedUser()?.userId;
    if (!firebaseUid) return null;
    const user = await this.prisma.user.findFirst({
      where: { firebaseUid },
      select: { id: true },
    });
    return user?.id ?? null;
  }
}
