import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  PurchaseInvoiceStatus,
  PurchaseTaxCode,
  type PurchaseCostType,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { resolvePdfStorageBucket } from '../common/pdf/pdf-bucket.js';
import { PdfStorage } from '../common/pdf/pdf-storage.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { lockFinanceSettingsAndLoadFiscalLock } from '../finance/fiscal-lock.helpers.js';
import { resolvePostingDate } from './purchase-posting-date.js';
import { SiteContextService } from '../site/site-context.service.js';
import { resolveCurrentUser } from '../site/site.authorization.js';
import type {
  CreateVendorCreditNoteDto,
  ExpectedSupplierCreditListDto,
  OffsetVendorCreditNoteDto,
  VendorCreditCostTypeProposalDto,
  VendorCreditCostTypeProposalQueryDto,
  VendorCreditNoteListResponseDto,
  VendorCreditNoteResponseDto,
} from './dto/vendor-credit-note.dto.js';
import {
  readPurchaseDocument,
  sanitizePurchaseDocumentFilename,
} from './purchase-invoice-document.helpers.js';
import {
  ACTIVE_REVERSALS_INCLUDE,
  openAmount,
  PURCHASE_PAYMENT_ERROR_CODES,
  toPaymentDate,
} from './purchase-invoice-payment.helpers.js';
import {
  lockVendorBillNumbers,
  normalizeVendorInvoiceNumber,
  purchaseTaxPolicyForCountry,
  resolveExportTaxRate,
} from './purchase-invoice.helpers.js';
import {
  assertOffsetAllowed,
  parseCreditDate,
  rejectCreditNote,
  resolveCreditTaxRate,
  VENDOR_CREDIT_NOTE_ERROR_CODES as CODES,
  VENDOR_CREDIT_NOTE_MAX_AMOUNT,
} from './vendor-credit-note.helpers.js';
import {
  BILLED_STATUSES,
  openExpectedCredit,
} from './purchase-billed-goods.helpers.js';
import {
  billCostTypes,
  CREDIT_BILL_LINE_SELECT,
  CREDIT_COST_TYPE_SELECT,
  creditCostType,
} from './vendor-credit-cost-type.js';
import { releaseSettledGoods } from './purchase-billed-goods.release.js';
import {
  assertAuthorizedLegalEntity,
  purchaseLegalEntityWhere,
  resolveAuthorizedPurchaseScope,
} from './purchase-legal-entity-scope.js';

import Decimal = Prisma.Decimal;

export const VENDOR_CREDIT_PAGE_SIZE_MAX = 100;
const DEFAULT_PAGE_SIZE = 20;

type UploadedDocument = { originalname?: string; buffer?: Buffer } | undefined;

const VIEW_INCLUDE = {
  vendor: { select: { name: true } },
  purchase_invoice: {
    select: {
      invoice_number: true,
      vendor_invoice_number: true,
      lines: { select: CREDIT_BILL_LINE_SELECT },
    },
  },
  return_credits: CREDIT_COST_TYPE_SELECT.return_credits,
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
    posting_date: row.posting_date,
    total_amount: row.total_amount.toFixed(2),
    remaining_amount: row.remaining_amount.toFixed(2),
    tax_rate: row.tax_rate.toFixed(2),
    tax_code: row.tax_code,
    cost_type: creditCostType(row),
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

  private async authorizedLegalEntityIds(tenantId: string): Promise<string[]> {
    const { authorizedLegalEntityIds } = await resolveAuthorizedPurchaseScope(
      this.prisma,
      this.siteContext,
      tenantId,
    );
    return authorizedLegalEntityIds;
  }

  async list(query: {
    vendorId?: string;
    openOnly?: boolean;
    /** Only notes that can settle this bill: same supplier and legal entity. */
    forBillId?: string;
    page?: number;
    pageSize?: number;
  }): Promise<VendorCreditNoteListResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const page = query.page ?? 1;
    const pageSize = Math.min(
      query.pageSize ?? DEFAULT_PAGE_SIZE,
      VENDOR_CREDIT_PAGE_SIZE_MAX,
    );
    const scope = await this.listScope(tenantId, query);
    const openWhere = { ...scope, remaining_amount: { gt: 0 } };
    const where = query.openOnly ? openWhere : scope;
    const [rows, totalCount, open] = await Promise.all([
      this.prisma.vendorCreditNote.findMany({
        where,
        include: VIEW_INCLUDE,
        orderBy: [{ credit_date: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.vendorCreditNote.count({ where }),
      this.prisma.vendorCreditNote.aggregate({
        where: openWhere,
        _sum: { remaining_amount: true },
      }),
    ]);
    const pageCount = Math.ceil(totalCount / pageSize);
    return {
      data: rows.map(toView),
      meta: {
        page,
        pageSize,
        totalCount,
        pageCount,
        hasMore: page < pageCount,
      },
      open_total: (open._sum.remaining_amount ?? new Decimal(0)).toFixed(2),
    };
  }

  /** Which notes of the tenant a list is about. */
  private async listScope(
    tenantId: string,
    query: { vendorId?: string; forBillId?: string },
  ): Promise<Prisma.VendorCreditNoteWhereInput & { tenant_id: string }> {
    const authorized = await this.authorizedLegalEntityIds(tenantId);
    const authorizedScope = purchaseLegalEntityWhere(authorized);
    if (!query.forBillId) {
      return {
        tenant_id: tenantId,
        ...(query.vendorId ? { vendor_id: query.vendorId } : {}),
        AND: [authorizedScope],
      };
    }
    const bill = await this.prisma.purchaseInvoice.findFirst({
      where: { id: query.forBillId, tenant_id: tenantId, ...authorizedScope },
      select: { vendor_id: true, legal_entity_id: true },
    });
    if (!bill) throw new NotFoundException('Invoice not found');
    return {
      tenant_id: tenantId,
      vendor_id: bill.vendor_id,
      AND: [
        authorizedScope,
        // A bill without a company can take any credit of its supplier (within caller's authorized LEs).
        ...(bill.legal_entity_id
          ? [
              {
                OR: [
                  { legal_entity_id: bill.legal_entity_id },
                  { legal_entity_id: null },
                ],
              },
            ]
          : []),
      ],
    };
  }

  /** AUT-4594: posted bills with a complaint whose credit no supplier credit covers yet, oldest first. */
  async listExpected(
    vendorId?: string,
  ): Promise<ExpectedSupplierCreditListDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const authorized = await this.authorizedLegalEntityIds(tenantId);
    const bills = await this.prisma.purchaseInvoice.findMany({
      where: {
        tenant_id: tenantId,
        status: { in: BILLED_STATUSES },
        reverses_invoice_id: null,
        reversals: { none: {} },
        lines: { some: { expected_credit: { gt: 0 } } },
        ...(vendorId ? { vendor_id: vendorId } : {}),
        ...purchaseLegalEntityWhere(authorized),
      },
      select: {
        id: true,
        invoice_number: true,
        vendor_invoice_number: true,
        vendor_id: true,
        vendor: { select: { name: true } },
        lines: { select: { expected_credit: true } },
        vendorCreditNotes: { select: { total_amount: true } },
        payments: {
          where: { cancelled_at: null },
          select: {
            amount: true,
            cancelled_at: true,
            vendor_credit_note: { select: { purchase_invoice_id: true } },
          },
        },
      },
      orderBy: [{ invoice_date: 'asc' }, { id: 'asc' }],
    });
    return {
      data: bills.flatMap((bill) => {
        const open = openExpectedCredit(bill);
        if (open.lte(0)) return [];
        return [
          {
            purchase_invoice_id: bill.id,
            purchase_invoice_number:
              bill.invoice_number ?? bill.vendor_invoice_number,
            vendor_id: bill.vendor_id,
            vendor_name: bill.vendor.name,
            open_amount: open.toFixed(2),
          },
        ];
      }),
    };
  }

  /** AUT-4885: the cost type a credit for this bill gets when none is picked. */
  async proposeCostType(
    query: VendorCreditCostTypeProposalQueryDto,
  ): Promise<VendorCreditCostTypeProposalDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const authorized = await this.authorizedLegalEntityIds(tenantId);
    const bill = await this.prisma.purchaseInvoice.findFirst({
      where: {
        id: query.purchaseInvoiceId,
        tenant_id: tenantId,
        ...purchaseLegalEntityWhere(authorized),
      },
      select: { lines: { select: CREDIT_BILL_LINE_SELECT } },
    });
    if (!bill) throw new NotFoundException('Invoice not found');
    const types = billCostTypes(bill.lines, {
      tax_code: query.taxCode,
      tax_rate: query.taxRate,
      export_tax_rate: query.exportTaxRate,
    });
    return { cost_type: types[0] ?? null, several: types.length > 1 };
  }

  /** AUT-4885: changes the cost type as long as no export run contains the credit. */
  async setCostType(
    id: string,
    costType: PurchaseCostType | null,
  ): Promise<VendorCreditNoteResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const where = {
      id,
      tenant_id: tenantId,
      ...purchaseLegalEntityWhere(
        await this.authorizedLegalEntityIds(tenantId),
      ),
    };
    const credit = await this.prisma.vendorCreditNote.findFirst({
      where,
      select: { id: true },
    });
    if (!credit) throw notFound();
    const exported = await this.prisma.accountingExport.findFirst({
      where: {
        tenant_id: tenantId,
        withdrawn_at: null,
        document_manifest: { array_contains: [{ id }] },
      },
      select: { id: true },
    });
    if (exported) {
      throw new ConflictException({
        code: CODES.EXPORTED,
        message: 'The credit note is already part of an accounting export.',
      });
    }
    await this.prisma.vendorCreditNote.updateMany({
      where,
      data: { cost_type: costType, cost_type_chosen: true },
    });
    return toView(
      await this.prisma.vendorCreditNote.findFirstOrThrow({
        where,
        include: VIEW_INCLUDE,
      }),
    );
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
    const prepared = await this.prepare(dto, file, now);
    const row = await this.prisma.$transaction((tx) =>
      this.insert(tx, prepared),
    );
    return toView(row);
  }

  /** Checks the input and stores the document; `insert` then books the note in the caller's transaction. */
  async prepare(
    dto: CreateVendorCreditNoteDto,
    file: UploadedDocument,
    now: Date = new Date(),
  ) {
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

    const { legalEntity, billLines } = await this.resolveBooking(
      tenantId,
      vendor.id,
      dto.purchaseInvoiceId,
    );
    const taxCode = dto.taxCode ?? PurchaseTaxCode.DOMESTIC;
    const policy = purchaseTaxPolicyForCountry(legalEntity.country_iso);
    const taxRate = resolveCreditTaxRate(taxCode, dto.taxRate, policy);
    const exportTaxRate = resolveExportTaxRate(
      taxCode,
      dto.exportTaxRate,
      policy,
    );
    const userId = await this.currentUserId(tenantId);
    const id = randomUUID();
    const document = await this.publishDocument(tenantId, id, file);
    return {
      dto,
      tenantId,
      id,
      creditNumber,
      creditDate,
      vendorId: vendor.id,
      legalEntityId: legalEntity.id,
      numberKey: normalizeVendorInvoiceNumber(creditNumber),
      taxCode,
      taxRate,
      exportTaxRate,
      costType:
        dto.costType === undefined
          ? (billCostTypes(billLines, {
              tax_code: taxCode,
              tax_rate: taxRate,
              export_tax_rate: exportTaxRate,
            })[0] ?? null)
          : dto.costType,
      costTypeChosen: dto.costType !== undefined,
      userId,
      document,
    };
  }

  async insert(
    tx: Prisma.TransactionClient,
    prepared: Awaited<ReturnType<VendorCreditNoteService['prepare']>>,
  ) {
    const { dto, tenantId, vendorId, legalEntityId, numberKey } = prepared;
    // AUT-2878: saving books the credit note, so the lock date of its legal entity applies to the posting date.
    const postingDate = resolvePostingDate(
      prepared.creditDate,
      dto.postingDate ? new Date(dto.postingDate) : null,
      await lockFinanceSettingsAndLoadFiscalLock(tx, tenantId, legalEntityId),
    );
    await lockVendorBillNumbers(tx, tenantId, vendorId);
    const duplicate = await tx.vendorCreditNote.findFirst({
      where: {
        tenant_id: tenantId,
        vendor_id: vendorId,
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
    const created = await tx.vendorCreditNote.create({
      data: {
        id: prepared.id,
        tenant_id: tenantId,
        vendor_id: vendorId,
        purchase_invoice_id: dto.purchaseInvoiceId || null,
        legal_entity_id: legalEntityId,
        credit_number: prepared.creditNumber,
        credit_number_normalized: numberKey,
        credit_date: prepared.creditDate,
        posting_date: postingDate,
        total_amount: new Decimal(dto.amount),
        remaining_amount: new Decimal(dto.amount),
        tax_rate: prepared.taxRate,
        tax_code: prepared.taxCode,
        export_tax_rate: prepared.exportTaxRate,
        cost_type: prepared.costType,
        cost_type_chosen: prepared.costTypeChosen,
        ...prepared.document,
        created_by_user_id: prepared.userId,
      },
      include: VIEW_INCLUDE,
    });
    if (dto.purchaseInvoiceId) {
      await releaseSettledGoods(tx, tenantId, dto.purchaseInvoiceId);
    }
    return created;
  }

  /** Entity and country of the referenced bill, else of the active site; and the lines of that bill. */
  private async resolveBooking(
    tenantId: string,
    vendorId: string,
    billId: string | undefined,
  ) {
    const entitySelect = { select: { id: true, country_iso: true } } as const;
    let billLines: Parameters<typeof billCostTypes>[0] = [];
    if (billId) {
      const authorized = await this.authorizedLegalEntityIds(tenantId);
      const bill = await this.prisma.purchaseInvoice.findFirst({
        where: {
          id: billId,
          tenant_id: tenantId,
          vendor_id: vendorId,
          status: {
            in: [PurchaseInvoiceStatus.POSTED, PurchaseInvoiceStatus.PAID],
          },
          ...purchaseLegalEntityWhere(authorized),
        },
        select: {
          legal_entity: entitySelect,
          lines: { select: CREDIT_BILL_LINE_SELECT },
        },
      });
      if (!bill) {
        rejectCreditNote(
          CODES.BILL_INVALID,
          'The bill must be a posted bill of the same supplier.',
        );
      }
      billLines = bill.lines;
      if (bill.legal_entity) {
        return { legalEntity: bill.legal_entity, billLines };
      }
    }
    const site = await this.prisma.site.findFirst({
      where: { id: await this.siteContext.getSiteId(), tenant_id: tenantId },
      select: { legal_entity: entitySelect },
    });
    if (!site) throw new NotFoundException('Active site not found');
    return { legalEntity: site.legal_entity, billLines };
  }

  private async publishDocument(
    tenantId: string,
    creditNoteId: string,
    file: UploadedDocument,
  ) {
    const { body, type, sha256 } = readPurchaseDocument(file?.buffer);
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
    const authorized = await this.authorizedLegalEntityIds(tenantId);
    const row = await this.prisma.vendorCreditNote.findFirst({
      where: {
        id,
        tenant_id: tenantId,
        ...purchaseLegalEntityWhere(authorized),
      },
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
    const authorized = await this.authorizedLegalEntityIds(tenantId);
    const authorizedScope = purchaseLegalEntityWhere(authorized);
    const userId = await this.currentUserId(tenantId);
    const row = await this.prisma.$transaction(async (tx) => {
      // Touch-locks: concurrent offsets of one note, then payments of one bill, run one after the other.
      await tx.vendorCreditNote.updateMany({
        where: { id, tenant_id: tenantId, ...authorizedScope },
        data: { updatedAt: now },
      });
      await tx.purchaseInvoice.updateMany({
        where: {
          id: dto.purchaseInvoiceId,
          tenant_id: tenantId,
          ...authorizedScope,
        },
        data: { updatedAt: now },
      });
      const credit = await tx.vendorCreditNote.findFirst({
        where: { id, tenant_id: tenantId, ...authorizedScope },
        include: VIEW_INCLUDE,
      });
      if (!credit) throw notFound();
      const bill = await tx.purchaseInvoice.findFirst({
        where: {
          id: dto.purchaseInvoiceId,
          tenant_id: tenantId,
          ...authorizedScope,
        },
        include: { payments: true, reversals: ACTIVE_REVERSALS_INCLUDE },
      });
      if (!bill) throw new NotFoundException('Invoice not found');
      assertAuthorizedLegalEntity(
        authorized,
        credit.legal_entity_id,
        'Supplier credit note not found.',
      );
      assertAuthorizedLegalEntity(authorized, bill.legal_entity_id);
      const open = openAmount(bill.total_amount, bill.payments);
      assertOffsetAllowed(credit, bill, amount, open);
      await tx.vendorCreditNote.updateMany({
        where: { id: credit.id, tenant_id: tenantId },
        data: { remaining_amount: { decrement: amount } },
      });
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
      await releaseSettledGoods(tx, tenantId, bill.id);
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
