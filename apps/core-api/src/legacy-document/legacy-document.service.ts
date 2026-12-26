import {
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  StreamableFile,
} from '@nestjs/common';
import {
  AuditLogAction,
  LegacyDocumentType,
  type Prisma,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { PdfStorage } from '../common/pdf/pdf-storage.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  LegacyDocumentDetailDto,
  LegacyDocumentListResponseDto,
  ListLegacyDocumentsQueryDto,
  SetLegacyDocumentHoldDto,
} from './legacy-document.dto.js';
import { loadLegacyCorrectionLinks } from './legacy-document-links.js';
import { toLegacyDetail, toLegacySummary } from './legacy-document.mapper.js';

const DEFAULT_LIMIT = 50;
const HOLD_ROLES = new Set(['OWNER', 'ADMIN']);

/** Open items belong to the open-item import and its own permission, never to the history. */
const HISTORY_ONLY = { doc_type: { not: LegacyDocumentType.OPEN_ITEM } };

type Cursor = { d: string; i: string };

function encodeCursor(row: { doc_date: Date; id: string }): string {
  const cursor: Cursor = {
    d: row.doc_date.toISOString().slice(0, 10),
    i: row.id,
  };
  return Buffer.from(JSON.stringify(cursor)).toString('base64url');
}

const CURSOR_DATE = /^\d{4}-\d{2}-\d{2}$/;
const CURSOR_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function decodeCursor(raw: string | undefined): Cursor | null {
  if (!raw) {
    return null;
  }
  try {
    const value = JSON.parse(
      Buffer.from(raw, 'base64url').toString('utf8'),
    ) as Partial<Cursor> | null;
    return typeof value?.d === 'string' &&
      typeof value.i === 'string' &&
      CURSOR_DATE.test(value.d) &&
      !Number.isNaN(Date.parse(`${value.d}T00:00:00.000Z`)) &&
      CURSOR_ID.test(value.i)
      ? { d: value.d, i: value.i }
      : null;
  } catch {
    return null;
  }
}

function cursorWhere(cursor: Cursor | null): Prisma.LegacyDocumentWhereInput {
  if (!cursor) {
    return {};
  }
  const date = new Date(`${cursor.d}T00:00:00.000Z`);
  return {
    OR: [{ doc_date: { lt: date } }, { doc_date: date, id: { lt: cursor.i } }],
  };
}

/** Read-only access to imported legacy history. Nothing here creates or edits a document. */
@Injectable()
export class LegacyDocumentService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(PdfStorage) private readonly pdfStorage: PdfStorage,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async list(
    query: ListLegacyDocumentsQueryDto,
  ): Promise<LegacyDocumentListResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const limit = query.limit ?? DEFAULT_LIMIT;
    const customerFilter = query.customer_id
      ? {
          OR: [
            { customer_id: query.customer_id },
            { bill_to_customer_id: query.customer_id },
          ],
        }
      : null;
    const cursorFilter = cursorWhere(decodeCursor(query.cursor));
    const rows = await this.prisma.legacyDocument.findMany({
      where: {
        tenant_id: tenantId,
        ...HISTORY_ONLY,
        ...(query.vehicle_id ? { vehicle_id: query.vehicle_id } : {}),
        AND: [customerFilter ?? {}, cursorFilter],
      },
      orderBy: [{ doc_date: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const page = rows.slice(0, limit);
    return {
      data: page.map(toLegacySummary),
      next_cursor:
        rows.length > limit ? encodeCursor(page[page.length - 1]) : null,
    };
  }

  async findOne(id: string): Promise<LegacyDocumentDetailDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const row = await this.prisma.legacyDocument.findFirst({
      where: { id, tenant_id: tenantId, ...HISTORY_ONLY },
      include: { lines: { orderBy: { line_no: 'asc' } } },
    });
    if (!row) {
      throw new NotFoundException('Legacy document not found');
    }
    return {
      ...toLegacyDetail(row, row.lines),
      ...(await loadLegacyCorrectionLinks(this.prisma, row)),
    };
  }

  async getPdf(id: string): Promise<StreamableFile> {
    const tenantId = await this.tenantContext.getTenantId();
    const row = await this.prisma.legacyDocument.findFirst({
      where: { id, tenant_id: tenantId, ...HISTORY_ONLY },
      select: { doc_no: true, file_ref: true },
    });
    if (!row?.file_ref) {
      throw new NotFoundException('Original PDF is not available');
    }
    const pdf = await this.pdfStorage.getPdfStream({ key: row.file_ref });
    const safeName = row.doc_no.replace(/[^A-Za-z0-9._-]+/g, '_');
    return new StreamableFile(pdf.stream, {
      type: 'application/pdf',
      disposition: `attachment; filename="altbeleg-${safeName}.pdf"`,
      length: pdf.contentLength ?? undefined,
    });
  }

  /** The only mutable field of a legacy document; every change is audited. */
  async setLegalHold(
    id: string,
    dto: SetLegacyDocumentHoldDto,
  ): Promise<LegacyDocumentDetailDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const actor = this.tenantContext.getAuthenticatedUser();
    if (!actor?.role || !HOLD_ROLES.has(actor.role)) {
      throw new ForbiddenException('Only owners and admins manage legal holds');
    }
    await this.prisma.$transaction(async (tx) => {
      const row = await tx.legacyDocument.findFirst({
        where: { id, tenant_id: tenantId, ...HISTORY_ONLY },
        select: { legal_hold: true },
      });
      if (!row) {
        throw new NotFoundException('Legacy document not found');
      }
      if (row.legal_hold === dto.legal_hold) {
        return;
      }
      await tx.legacyDocument.update({
        where: { id },
        data: { legal_hold: dto.legal_hold },
      });
      await this.audit.recordTenantMutation(
        {
          entityType: 'LegacyDocument',
          entityId: id,
          action: AuditLogAction.UPDATE,
          actorUserId: actor?.userId ?? null,
          source: 'legacy-document.legal-hold',
          before: { legal_hold: row.legal_hold },
          after: { legal_hold: dto.legal_hold, reason: dto.reason ?? null },
        },
        tx,
      );
    });
    return this.findOne(id);
  }
}
