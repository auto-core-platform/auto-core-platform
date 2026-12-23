import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { Prisma, PurchaseInvoiceStatus, PurchaseTaxCode } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { resolvePdfStorageBucket } from '../common/pdf/pdf-bucket.js';
import { PdfStorage } from '../common/pdf/pdf-storage.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { resolveCurrentUser } from '../site/site.authorization.js';
import type {
  CreateVendorCreditNoteDto,
  OffsetVendorCreditNoteDto,
  VendorCreditNoteResponseDto,
} from './dto/vendor-credit-note.dto.js';
import {
  assertPurchaseDocument,
  detectPurchaseDocumentType,
  purchaseDocumentSha256,
  sanitizePurchaseDocumentFilename,
} from './purchase-invoice-document.helpers.js';
import {
  openAmount,
  PURCHASE_PAYMENT_ERROR_CODES,
  toPaymentDate,
} from './purchase-invoice-payment.helpers.js';
import {
  lockVendorBillNumbers,
  normalizeVendorInvoiceNumber,
  purchaseTaxPolicyForCountry,
} from './purchase-invoice.helpers.js';
import {
  parseCreditDate,
  rejectCreditNote,
  remainingCredit,
  resolveCreditTaxRate,
  VENDOR_CREDIT_NOTE_ERROR_CODES as CODES,
  VENDOR_CREDIT_NOTE_MAX_AMOUNT,
} from './vendor-credit-note.helpers.js';

import Decimal = Prisma.Decimal;

type UploadedDocument = { originalname?: string; buffer?: Buffer } | undefined;

const VIEW_INCLUDE = {
  vendor: { select: { name: true } },
  purchase_invoice: {
    select: { invoice_number: true, vendor_invoice_number: true },
  },
  offsets: {
    where: { cancelled_at: null },
    select: { amount: true, discount_amount: true },
  },
} satisfies Prisma.VendorCreditNoteInclude;

type ViewRow = Prisma.VendorCreditNoteGetPayload<{
  include: typeof VIEW_INCLUDE;
}>;

function toView(row: ViewRow): VendorCreditNoteResponseDto {
  const bill = row.purchase_invoice;
  return {
    id: row.id,
    vendor_id: row.vendor_id,
    vendor_name: row.vendor.name,
    credit_number: row.credit_number,
    credit_date: row.credit_date,
    total_amount: row.total_amount.toFixed(2),
    remaining_amount: remainingCredit(row.total_amount, row.offsets).toFixed(2),
    tax_rate: row.tax_rate.toFixed(2),
    tax_code: row.tax_code,
    purchase_invoice_id: row.purchase_invoice_id,
    purchase_invoice_number: bill
      ? (bill.invoice_number ?? bill.vendor_invoice_number)
      : null,
    document_filename: row.document_filename,
  };
}

function notFound(): NotFoundException {
  return new NotFoundException({
    code: CODES.NOT_FOUND,
    message: 'Supplier credit note not found.',
  });
}

/** Supplier credit notes (AUT-2779): record with document, list, offset against bills. */
@Injectable()
export class VendorCreditNoteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly storage: PdfStorage,
  ) {}

  async list(query: {
    vendorId?: string;
    openOnly?: boolean;
  }): Promise<VendorCreditNoteResponseDto[]> {
    const tenantId = await this.tenantContext.getTenantId();
    const rows = await this.prisma.vendorCreditNote.findMany({
      where: {
        tenant_id: tenantId,
        ...(query.vendorId ? { vendor_id: query.vendorId } : {}),
      },
      include: VIEW_INCLUDE,
      orderBy: [{ credit_date: 'desc' }, { id: 'asc' }],
    });
    const views = rows.map(toView);
    return query.openOnly
      ? views.filter((view) => view.remaining_amount !== '0.00')
      : views;
  }

  private async currentUserId(tenantId: string): Promise<string | null> {
    const user = await resolveCurrentUser(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    return user?.id ?? null;
  }

  async create(
    dto: CreateVendorCreditNoteDto,
    file: UploadedDocument,
    now: Date = new Date(),
  ): Promise<VendorCreditNoteResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const creditNumber = dto.creditNumber.trim();
    if (!creditNumber) {
      rejectCreditNote(
        CODES.NUMBER_REQUIRED,
        'The credit note number must not be empty.',
      );
    }
    if (!(dto.amount > 0 && dto.amount <= VENDOR_CREDIT_NOTE_MAX_AMOUNT)) {
      rejectCreditNote(
        CODES.AMOUNT_INVALID,
        'The amount of a credit note must be positive.',
      );
    }
    const creditDate = parseCreditDate(dto.creditDate, now);
    const vendor = await this.prisma.vendor.findFirst({
      where: { id: dto.vendorId, tenant_id: tenantId },
      select: { id: true },
    });
    if (!vendor) throw new NotFoundException('Vendor not found');

    const legalEntity = await this.resolveLegalEntity(
      tenantId,
      vendor.id,
      dto.purchaseInvoiceId,
    );
    const taxCode = dto.taxCode ?? PurchaseTaxCode.DOMESTIC;
    const taxRate = resolveCreditTaxRate(
      taxCode,
      dto.taxRate,
      purchaseTaxPolicyForCountry(legalEntity.country_iso),
    );
    const userId = await this.currentUserId(tenantId);
    const id = randomUUID();
    const document = await this.publishDocument(tenantId, id, file);
    const numberKey = normalizeVendorInvoiceNumber(creditNumber);

    const row = await this.prisma.$transaction(async (tx) => {
      await lockVendorBillNumbers(tx, tenantId, vendor.id);
      const duplicate = await tx.vendorCreditNote.findFirst({
        where: {
          tenant_id: tenantId,
          vendor_id: vendor.id,
          credit_number_normalized: numberKey,
        },
        select: { id: true },
      });
      if (duplicate) {
        throw new ConflictException({
          code: CODES.DUPLICATE_NUMBER,
          message: 'This supplier already has a credit note with this number.',
        });
      }
      return tx.vendorCreditNote.create({
        data: {
          id,
          tenant_id: tenantId,
          vendor_id: vendor.id,
          purchase_invoice_id: dto.purchaseInvoiceId || null,
          legal_entity_id: legalEntity.id,
          credit_number: creditNumber,
          credit_number_normalized: numberKey,
          credit_date: creditDate,
          total_amount: new Decimal(dto.amount),
          tax_rate: taxRate,
          tax_code: taxCode,
          ...document,
          created_by_user_id: userId,
        },
        include: VIEW_INCLUDE,
      });
    });
    return toView(row);
  }

  /** Entity and country of the referenced bill, else of the active site. */
  private async resolveLegalEntity(
    tenantId: string,
    vendorId: string,
    billId: string | undefined,
  ): Promise<
    Prisma.LegalEntityGetPayload<{
      select: { id: true; country_iso: true };
    }>
  > {
    const entitySelect = { select: { id: true, country_iso: true } } as const;
    if (billId) {
      const bill = await this.prisma.purchaseInvoice.findFirst({
        where: {
          id: billId,
          tenant_id: tenantId,
          vendor_id: vendorId,
          status: {
            in: [PurchaseInvoiceStatus.POSTED, PurchaseInvoiceStatus.PAID],
          },
        },
        select: { legal_entity: entitySelect },
      });
      if (!bill) {
        rejectCreditNote(
          CODES.BILL_INVALID,
          'The bill must be a posted bill of the same supplier.',
        );
      }
      if (bill.legal_entity) return bill.legal_entity;
    }
    const site = await this.prisma.site.findFirst({
      where: { id: await this.siteContext.getSiteId(), tenant_id: tenantId },
      select: { legal_entity: entitySelect },
    });
    if (!site) throw new NotFoundException('Active site not found');
    return site.legal_entity;
  }

  private async publishDocument(
    tenantId: string,
    creditNoteId: string,
    file: UploadedDocument,
  ) {
    const body = file?.buffer;
    assertPurchaseDocument(body);
    const type = detectPurchaseDocumentType(body);
    if (!type) {
      throw new UnsupportedMediaTypeException({
        code: 'PURCHASE_DOCUMENT_TYPE_UNSUPPORTED',
        message: 'Only PDF, JPG and PNG files are allowed',
      });
    }
    const sha256 = purchaseDocumentSha256(body);
    const key = `vendor-credit-notes/${tenantId}/${creditNoteId}/document-${sha256}.${type.extension}`;
    await this.storage.publishImmutableObject({
      key,
      body,
      contentType: type.contentType,
      customMetadata: {
        tenant_id: tenantId,
        vendor_credit_note_id: creditNoteId,
        document_kind: 'VENDOR_CREDIT_NOTE_DOCUMENT',
      },
    });
    return {
      document_storage_bucket: resolvePdfStorageBucket(),
      document_storage_key: key,
      document_sha256: sha256,
      // multer reads the multipart filename as latin1
      document_filename: sanitizePurchaseDocumentFilename(
        file?.originalname
          ? Buffer.from(file.originalname, 'latin1').toString('utf8')
          : undefined,
        type.extension,
      ),
      document_content_type: type.contentType,
      document_size_bytes: body.length,
    };
  }

  async download(id: string): Promise<{
    stream: Readable;
    filename: string;
    contentType: string;
    contentLength: number | null;
  }> {
    const tenantId = await this.tenantContext.getTenantId();
    const row = await this.prisma.vendorCreditNote.findFirst({
      where: { id, tenant_id: tenantId },
    });
    if (!row) throw notFound();
    const object = await this.storage.getPdfStream({
      bucket: row.document_storage_bucket,
      key: row.document_storage_key,
    });
    return {
      stream: object.stream,
      filename: row.document_filename,
      contentType: row.document_content_type,
      contentLength: object.contentLength,
    };
  }

  /**
   * Settles part of a posted bill with the credit: a payment row without money that points at the
   * credit note. Cancelling that payment reverses the offset.
   */
  async offset(
    id: string,
    dto: OffsetVendorCreditNoteDto,
    now: Date = new Date(),
  ): Promise<VendorCreditNoteResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const amount = new Decimal(dto.amount);
    if (!amount.gt(0)) {
      rejectCreditNote(
        PURCHASE_PAYMENT_ERROR_CODES.AMOUNT_INVALID,
        'The payment amount must be positive.',
      );
    }
    const userId = await this.currentUserId(tenantId);
    const row = await this.prisma.$transaction(async (tx) => {
      // Touch-locks: concurrent offsets of one note, then payments of one bill, run one after the other.
      await tx.vendorCreditNote.updateMany({
        where: { id, tenant_id: tenantId },
        data: { updatedAt: now },
      });
      await tx.purchaseInvoice.updateMany({
        where: { id: dto.purchaseInvoiceId, tenant_id: tenantId },
        data: { updatedAt: now },
      });
      const credit = await tx.vendorCreditNote.findFirst({
        where: { id, tenant_id: tenantId },
        include: VIEW_INCLUDE,
      });
      if (!credit) throw notFound();
      const bill = await tx.purchaseInvoice.findFirst({
        where: { id: dto.purchaseInvoiceId, tenant_id: tenantId },
        include: { payments: true },
      });
      if (!bill) throw new NotFoundException('Invoice not found');
      if (bill.vendor_id !== credit.vendor_id) {
        rejectCreditNote(
          CODES.VENDOR_MISMATCH,
          'The credit note and the bill belong to different suppliers.',
        );
      }
      if (bill.status !== PurchaseInvoiceStatus.POSTED) {
        rejectCreditNote(
          PURCHASE_PAYMENT_ERROR_CODES.NOT_PAYABLE,
          'Payments can only be recorded on posted, unpaid bills.',
        );
      }
      const open = openAmount(bill.total_amount, bill.payments);
      if (amount.gt(open)) {
        rejectCreditNote(
          PURCHASE_PAYMENT_ERROR_CODES.EXCEEDS_OPEN,
          'The payment exceeds the open amount of the bill.',
        );
      }
      if (amount.gt(remainingCredit(credit.total_amount, credit.offsets))) {
        rejectCreditNote(
          CODES.EXCEEDS_CREDIT,
          'The amount exceeds the remaining credit.',
        );
      }
      await tx.purchaseInvoicePayment.create({
        data: {
          tenant_id: tenantId,
          purchase_invoice_id: bill.id,
          vendor_credit_note_id: credit.id,
          paid_at: toPaymentDate(undefined, now),
          amount,
          recorded_by_user_id: userId,
        },
      });
      if (amount.eq(open)) {
        await tx.purchaseInvoice.updateMany({
          where: {
            id: bill.id,
            tenant_id: tenantId,
            status: PurchaseInvoiceStatus.POSTED,
          },
          data: { status: PurchaseInvoiceStatus.PAID },
        });
      }
      return tx.vendorCreditNote.findFirstOrThrow({
        where: { id, tenant_id: tenantId },
        include: VIEW_INCLUDE,
      });
    });
    return toView(row);
  }
}
