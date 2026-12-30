import { Injectable, NotFoundException } from '@nestjs/common';
import {
  AuditLogAction,
  CustomerType,
  InvoiceTaxMode,
  Prisma,
  VehicleAcquisitionKind,
  VehicleLedgerEntryType,
  VehiclePurchaseBillDecision,
  VehiclePurchaseStatus,
} from '@prisma/client';
import type { Readable } from 'node:stream';
import { AuditService } from '../../audit/audit.service.js';
import { resolvePdfStorageBucket } from '../../common/pdf/pdf-bucket.js';
import { PdfStorage } from '../../common/pdf/pdf-storage.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { lockFinanceSettings } from '../../finance/fiscal-lock.helpers.js';
import { loadLegalEntityLockDate } from '../../finance/legal-entity-finance-settings.helpers.js';
import { viennaToday } from '../../finance/receivables/receivables-bucket.js';
import { getErrorCode } from '../../invoices/invoice-pdf-archive.helpers.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  assertPurchaseDocument,
  detectPurchaseDocumentType,
  purchaseDocumentSha256,
  sanitizePurchaseDocumentFilename,
} from '../../purchase/purchase-invoice-document.helpers.js';
import { lockSitesAndAssertActive } from '../../site/document-retarget.helpers.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { requireActiveCurrentUser } from '../../site/site.authorization.js';
import { daysInStock } from '../vehicle-stock-reports.math.js';
import { billKey } from '../payables/vehicle-payable.helpers.js';
import { loadBilledSellerInvoiceKeys } from '../payables/vehicle-payable.queries.js';
import { VehicleLedgerService } from '../vehicle-ledger.service.js';
import { loadSiteVatRate } from '../vehicle-sale-vat.js';
import { vehiclePurchaseScope } from '../vehicle-purchase-scope.js';
import {
  assertBillVat,
  billBookingDay,
  billConflict,
  billFigures,
  billInvalid,
  bookingInstant,
  expectsSupplierBill,
  resultEffect,
} from './vehicle-purchase-bill.helpers.js';
import {
  BILL_PURCHASE_INCLUDE,
  findSaleOfPurchase,
  type BillPurchase,
} from './vehicle-purchase-bill.queries.js';
import type { ReconcileVehiclePurchaseBillDto } from './dto/vehicle-purchase-bill.dto.js';

const PAGE_SIZE = 10;

type Scope = { tenantId: string; siteIds: string[] };
type Upload = { originalname?: string; buffer?: Buffer } | undefined;
type BillDocument = { bucket: string; key: string; filename: string };

function sellerName(purchase: BillPurchase): string {
  const customer = purchase.customer;
  return (
    purchase.vendor?.name ??
    customer?.company_name ??
    [customer?.first_name, customer?.last_name].filter(Boolean).join(' ')
  );
}

/** "Rechnung abgleichen" (AUT-4605): the supplier bill of a received car and the cars still without one. */
@Injectable()
export class VehiclePurchaseBillService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly ledger: VehicleLedgerService,
    private readonly audit: AuditService,
    private readonly storage: PdfStorage,
  ) {}

  private scope(): Promise<Scope> {
    return vehiclePurchaseScope(this.tenantContext, this.siteContext);
  }

  async listMissing(page = 1, now = new Date()) {
    const { tenantId, siteIds } = await this.scope();
    const purchases = await this.prisma.vehiclePurchase.findMany({
      where: {
        tenant_id: tenantId,
        site_id: { in: siteIds },
        status: VehiclePurchaseStatus.RECEIVED,
        acquisition_kind: VehicleAcquisitionKind.DIRECT,
        payable_due_date: { not: null },
        supplier_bill: { is: null },
        OR: [
          { vendor_id: { not: null } },
          { customer: { is: { type: CustomerType.COMPANY } } },
        ],
      },
      include: BILL_PURCHASE_INCLUDE,
      orderBy: [{ received_at: 'asc' }, { id: 'asc' }],
    });
    const billed = await loadBilledSellerInvoiceKeys(
      this.prisma,
      tenantId,
      purchases,
    );
    const missing = purchases.filter(
      ({ vendor_id, seller_invoice_number }) =>
        !vendor_id ||
        !seller_invoice_number ||
        !billed.has(billKey(vendor_id, seller_invoice_number)),
    );
    return {
      data: missing
        .slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
        .map((purchase) => ({
          id: purchase.id,
          purchase_number: purchase.purchase_number,
          seller_name: sellerName(purchase),
          vehicle: `${purchase.make} ${purchase.model}`,
          amount: purchase.purchase_price.toFixed(2),
          received_at: purchase.received_at!.toISOString(),
          age_days: daysInStock(purchase.received_at, now) ?? 0,
        })),
      meta: {
        total: missing.length,
        page,
        pageSize: PAGE_SIZE,
        pageCount: Math.ceil(missing.length / PAGE_SIZE),
      },
    };
  }

  async reconcile(
    purchaseId: string,
    dto: ReconcileVehiclePurchaseBillDto,
    file: Upload,
    now = new Date(),
  ): Promise<void> {
    const scope = await this.scope();
    const { id: userId } = await requireActiveCurrentUser(
      this.prisma,
      this.tenantContext,
      scope.tenantId,
    );
    if (dto.invoiceDate > viennaToday(now)) {
      billInvalid('DATE_INVALID', 'The bill date must not be in the future.');
    }
    // Refuse before the upload, so a refused request stores nothing.
    const found = await this.load(this.prisma, scope, purchaseId);
    this.assertOpen(found);
    assertBillVat(dto.vat, found.tax_basis);
    const document = await this.store(scope.tenantId, purchaseId, file);
    await this.prisma.$transaction(async (tx) => {
      const purchase = await this.lock(tx, scope, purchaseId, now);
      await this.assertNoSupplierBill(tx, scope.tenantId, purchase, dto);
      await this.book(tx, scope.tenantId, purchase, dto, document, userId);
    });
  }

  async download(purchaseId: string): Promise<{
    stream: Readable;
    filename: string;
    contentType: string;
  }> {
    const { tenantId, siteIds } = await this.scope();
    const bill = await this.prisma.vehiclePurchaseBill.findFirst({
      where: {
        tenant_id: tenantId,
        vehicle_purchase_id: purchaseId,
        vehicle_purchase: { site_id: { in: siteIds } },
      },
      select: { storage_bucket: true, storage_key: true, filename: true },
    });
    if (!bill)
      throw new NotFoundException({
        code: 'VEHICLE_PURCHASE_BILL_NOT_FOUND',
        message: 'Vehicle purchase bill not found',
      });
    const object = await this.storage.getPdfStream({
      bucket: bill.storage_bucket,
      key: bill.storage_key,
    });
    return {
      stream: object.stream,
      filename: bill.filename,
      contentType: 'application/pdf',
    };
  }

  private async load(
    db: Prisma.TransactionClient | PrismaService,
    scope: Scope,
    id: string,
  ): Promise<BillPurchase> {
    const purchase = await db.vehiclePurchase.findFirst({
      where: { id, tenant_id: scope.tenantId, site_id: { in: scope.siteIds } },
      include: BILL_PURCHASE_INCLUDE,
    });
    if (!purchase)
      throw new NotFoundException({
        code: 'VEHICLE_PURCHASE_NOT_FOUND',
        message: 'Vehicle purchase not found',
      });
    return purchase;
  }

  private assertOpen(purchase: BillPurchase): void {
    if (!expectsSupplierBill(purchase)) {
      billConflict('NOT_ELIGIBLE', 'This purchase takes no supplier bill.');
    }
    if (purchase.supplier_bill) {
      billConflict('EXISTS', 'The bill of this purchase is already entered.');
    }
  }

  /** Locks the sites of the purchase and of the car, so no sale or cancellation runs in between. */
  private async lock(
    tx: Prisma.TransactionClient,
    scope: Scope,
    id: string,
    now: Date,
  ): Promise<BillPurchase> {
    const found = await this.load(tx, scope, id);
    const sites = [found.site_id, found.vehicle?.site_id].flatMap((siteId) =>
      siteId ? [siteId] : [],
    );
    await lockSitesAndAssertActive(
      tx,
      scope.tenantId,
      [...new Set(sites)],
      'FOR NO KEY UPDATE',
    );
    await tx.vehiclePurchase.updateMany({
      where: { id, tenant_id: scope.tenantId },
      data: { updatedAt: now },
    });
    const purchase = await this.load(tx, scope, id);
    this.assertOpen(purchase);
    return purchase;
  }

  /** A bill already booked as a supplier bill is owed and exported there. */
  private async assertNoSupplierBill(
    tx: Prisma.TransactionClient,
    tenantId: string,
    purchase: BillPurchase,
    dto: ReconcileVehiclePurchaseBillDto,
  ): Promise<void> {
    if (!purchase.vendor_id) return;
    const numbers = [dto.invoiceNumber, purchase.seller_invoice_number].flatMap(
      (number) =>
        number
          ? [{ vendor_id: purchase.vendor_id, seller_invoice_number: number }]
          : [],
    );
    const booked = await loadBilledSellerInvoiceKeys(tx, tenantId, numbers);
    if (
      numbers.some((row) =>
        booked.has(billKey(purchase.vendor_id!, row.seller_invoice_number)),
      )
    ) {
      billConflict(
        'ALREADY_SUPPLIER_BILL',
        'This bill is already booked as a supplier bill.',
      );
    }
  }

  private async book(
    tx: Prisma.TransactionClient,
    tenantId: string,
    purchase: BillPurchase,
    dto: ReconcileVehiclePurchaseBillDto,
    document: BillDocument,
    userId: string,
  ): Promise<void> {
    const figures = billFigures(purchase.purchase_price, dto.net, dto.vat);
    const { decision, booking } = await this.settle(
      tx,
      tenantId,
      purchase,
      dto,
      figures.difference,
    );
    await tx.vehiclePurchaseBill.create({
      data: {
        tenant_id: tenantId,
        vehicle_purchase_id: purchase.id,
        invoice_number: dto.invoiceNumber.trim(),
        invoice_date: new Date(`${dto.invoiceDate}T00:00:00.000Z`),
        net: figures.net,
        vat: figures.vat,
        decision,
        difference: figures.difference,
        booking_date: booking ? new Date(`${booking.day}T00:00:00.000Z`) : null,
        vehicle_sale_id: booking?.saleId ?? null,
        tax_check_required: booking?.taxCheckRequired ?? false,
        storage_bucket: document.bucket,
        storage_key: document.key,
        filename: document.filename,
        created_by_user_id: userId,
      },
    });
    await this.auditBill(tx, purchase.id, userId, {
      supplier_bill: dto.invoiceNumber.trim(),
      decision,
      difference: figures.difference.toFixed(2),
      booking_date: booking?.day ?? null,
    });
  }

  /** Equal amounts are accepted as they are; only an accepted difference is booked. */
  private async settle(
    tx: Prisma.TransactionClient,
    tenantId: string,
    purchase: BillPurchase,
    dto: ReconcileVehiclePurchaseBillDto,
    difference: Prisma.Decimal,
  ) {
    if (difference.isZero()) {
      return { decision: VehiclePurchaseBillDecision.ACCEPTED, booking: null };
    }
    const booking =
      dto.decision === VehiclePurchaseBillDecision.ACCEPTED
        ? await this.postDifference(tx, tenantId, purchase, {
            difference,
            invoiceDay: dto.invoiceDate,
            invoiceNumber: dto.invoiceNumber,
          })
        : null;
    return { decision: dto.decision, booking };
  }

  private async auditBill(
    tx: Prisma.TransactionClient,
    purchaseId: string,
    userId: string,
    after: Record<string, string | null>,
  ): Promise<void> {
    await this.audit.recordTenantMutation(
      {
        entityType: 'VehiclePurchase',
        entityId: purchaseId,
        action: AuditLogAction.UPDATE,
        actorUserId: userId,
        source: 'vehicle-payable',
        before: null,
        after,
        diff: after,
      },
      tx,
    );
  }

  /**
   * Counter entries for the difference; the first receipt stays. A car still in stock changes its
   * cost, a sold one moves the difference to the result of that sale, whose tax stays as invoiced.
   */
  private async postDifference(
    tx: Prisma.TransactionClient,
    tenantId: string,
    purchase: BillPurchase,
    bill: {
      difference: Prisma.Decimal;
      invoiceDay: string;
      invoiceNumber: string;
    },
  ) {
    const siteId = purchase.site_id!;
    const site = await tx.site.findFirst({
      where: { id: siteId, tenant_id: tenantId },
      select: { legal_entity_id: true },
    });
    if (!site)
      throw new NotFoundException({
        code: 'VEHICLE_STOCK_SITE_NOT_FOUND',
        message: 'Site not found',
      });
    await lockFinanceSettings(tx, tenantId);
    const day = billBookingDay(
      bill.invoiceDay,
      await loadLegalEntityLockDate(tx, tenantId, site.legal_entity_id),
    );
    const vehicleId = purchase.vehicle_id!;
    const { sale } = await findSaleOfPurchase(
      tx,
      tenantId,
      vehicleId,
      purchase.id,
    );
    const row = {
      vehicleId,
      postingDate: bookingInstant(day),
      legalEntityId: site.legal_entity_id,
      notes: `Bill ${bill.invoiceNumber.trim()}`,
      // Right after the sale: part of the car's later cost, never of that sale's frozen tax.
      createdAt: sale ? new Date(sale.soldAt.getTime() + 1) : undefined,
    };
    await this.ledger.append(
      {
        ...row,
        entryType: VehicleLedgerEntryType.PURCHASE_CORRECTION,
        amount: bill.difference,
        vehiclePurchaseId: purchase.id,
        keepStockCost: Boolean(sale),
      },
      tx,
    );
    if (sale) {
      await this.ledger.append(
        {
          ...row,
          entryType: VehicleLedgerEntryType.COST_OF_SALE_CORRECTION,
          amount: resultEffect({
            price: purchase.purchase_price,
            difference: bill.difference,
            taxBasis: purchase.tax_basis,
            vatRate: await loadSiteVatRate(tx, tenantId, siteId),
          }),
          vehicleSaleId: sale.id,
        },
        tx,
      );
    }
    return {
      day,
      saleId: sale?.id ?? null,
      taxCheckRequired: sale?.taxMode === InvoiceTaxMode.MARGIN_SCHEME,
    };
  }

  private async store(
    tenantId: string,
    purchaseId: string,
    file: Upload,
  ): Promise<BillDocument> {
    const body = file?.buffer;
    assertPurchaseDocument(body);
    if (detectPurchaseDocumentType(body)?.extension !== 'pdf') {
      billInvalid('DOCUMENT_NOT_PDF', 'The bill must be a PDF file.');
    }
    const key = `vehicle-purchase-bills/${tenantId}/${purchaseId}/bill-${purchaseDocumentSha256(body)}.pdf`;
    try {
      await this.storage.publishImmutableObject({
        key,
        body,
        contentType: 'application/pdf',
        customMetadata: {
          tenant_id: tenantId,
          vehicle_purchase_id: purchaseId,
          document_kind: 'VEHICLE_PURCHASE_BILL',
        },
      });
    } catch (error) {
      // Same bytes uploaded before: the content-addressed object already exists.
      if (getErrorCode(error) !== 412) throw error;
    }
    return {
      bucket: resolvePdfStorageBucket(),
      key,
      // multer reads the multipart filename as latin1
      filename: sanitizePurchaseDocumentFilename(
        file?.originalname
          ? Buffer.from(file.originalname, 'latin1').toString('utf8')
          : undefined,
        'pdf',
      ),
    };
  }
}
