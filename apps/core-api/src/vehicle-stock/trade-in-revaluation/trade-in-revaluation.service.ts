import { Injectable, NotFoundException } from '@nestjs/common';
import {
  Prisma,
  VehiclePurchaseStatus,
  VehicleSaleStatus,
  VehicleTradeInRevaluationKind,
  VehicleTradeInRevaluationStatus,
} from '@prisma/client';
import { PdfStorage } from '../../common/pdf/pdf-storage.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { computeInvoiceBalance } from '../../finance/receivables/invoice-balance.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { VehiclePurchaseReversalService } from '../vehicle-purchase-reversal.service.js';
import type {
  ProposeTradeInValueDto,
  SaveTradeInArrivalDto,
} from './dto/trade-in-revaluation.dto.js';
import {
  checkUpload,
  storeUpload,
  type StoredFile,
  type UploadedDocument,
} from './trade-in-revaluation.files.js';
import {
  assertLowerValue,
  blockedError,
  loanAmountMissing,
  loanSplit,
  mileageDifference,
} from './trade-in-revaluation.helpers.js';
import {
  loadTradeInSale,
  valueBlock,
  type SaleScope,
  type TradeInSaleState,
} from './trade-in-revaluation.query.js';

/** AUT-4602: what arrived, and a new value for the trade-in as a proposal until the customer signed. */
/**
 * The entries of the sale's trade-in, and the history of one taken out after the invoice. Those of a car whose
 * early intake was undone (AUT-3586) stay stored but are not about this sale's trade-in.
 */
function ofSaleTradeIn<
  T extends {
    vehicle_purchase_id: string;
    kind: VehicleTradeInRevaluationKind;
  },
>(rows: T[], currentPurchaseId: string | null): T[] {
  const takenOut = new Set(
    rows
      .filter((row) => row.kind === VehicleTradeInRevaluationKind.TAKEN_OUT)
      .map((row) => row.vehicle_purchase_id),
  );
  return rows.filter(
    (row) =>
      row.vehicle_purchase_id === currentPurchaseId ||
      takenOut.has(row.vehicle_purchase_id),
  );
}

@Injectable()
export class TradeInRevaluationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly purchases: VehiclePurchaseReversalService,
    private readonly storage: PdfStorage,
  ) {}

  async scope(): Promise<SaleScope> {
    return {
      tenantId: await this.tenantContext.getTenantId(),
      siteIds: await this.siteContext.listAuthorizedSiteIds(),
    };
  }

  async getState(saleId: string) {
    const scope = await this.scope();
    const state = await loadTradeInSale(this.prisma, scope, saleId);
    const blockedCode = await valueBlock(
      this.prisma,
      this.purchases,
      scope.tenantId,
      state,
    );
    const stored = await this.prisma.vehicleTradeInRevaluation.findMany({
      where: { tenant_id: scope.tenantId, vehicle_sale_id: saleId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    const revaluations = ofSaleTradeIn(stored, state.sale.trade_in_purchase_id);
    return {
      sale_status: state.sale.status,
      blocked_code: state.purchase ? blockedCode : null,
      invoice_number: state.sale.invoice?.invoice_number ?? null,
      open_amount: openAmount(state),
      loan_amount_missing: loanAmountMissing(state.purchase),
      trade_in: state.purchase ? tradeInFacts(state.purchase) : null,
      revaluations: revaluations.map((row) => ({
        id: row.id,
        kind: row.kind,
        status: row.status,
        old_value: row.old_value.toFixed(2),
        new_value: row.new_value.toFixed(2),
        difference: row.old_value.sub(row.new_value).toFixed(2),
        reason: row.reason,
        photo_count: photosOf(row).length,
        signed: Boolean(row.signature_key),
        invoiced: row.invoiced,
        created_at: row.createdAt.toISOString(),
        applied_at: row.applied_at?.toISOString() ?? null,
        loan_split: state.purchase
          ? loanSplit(state.purchase, row.new_value)
          : null,
      })),
    };
  }

  async saveArrival(saleId: string, dto: SaveTradeInArrivalDto) {
    const scope = await this.scope();
    const { sale, purchase } = await loadTradeInSale(
      this.prisma,
      scope,
      saleId,
    );
    if (!purchase || sale.status === VehicleSaleStatus.CANCELLED) {
      throw blockedError('VEHICLE_TRADE_IN_VALUE_NOT_CHANGEABLE');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.vehiclePurchase.updateMany({
        where: { id: purchase.id, tenant_id: scope.tenantId },
        data: {
          arrival_mileage: dto.mileage,
          arrival_condition: dto.condition?.trim() || null,
        },
      });
    });
    return this.getState(saleId);
  }

  /** Stores a proposal; it replaces an earlier open one. Nothing is booked before the signature. */
  async propose(
    saleId: string,
    dto: ProposeTradeInValueDto,
    files: UploadedDocument[],
  ) {
    const scope = await this.scope();
    const state = await loadTradeInSale(this.prisma, scope, saleId);
    const blocked = await valueBlock(
      this.prisma,
      this.purchases,
      scope.tenantId,
      state,
    );
    const { purchase } = state;
    if (blocked || !purchase) {
      throw blockedError(blocked ?? 'VEHICLE_TRADE_IN_VALUE_NOT_CHANGEABLE');
    }
    const newValue = new Prisma.Decimal(dto.new_value);
    assertLowerValue(newValue, purchase.purchase_price);
    const uploads = files.map((file) => checkUpload(file, false));
    const photos: StoredFile[] = [];
    for (const upload of uploads) {
      photos.push(
        await storeUpload(this.storage, upload, {
          tenantId: scope.tenantId,
          saleId,
        }),
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.vehicleTradeInRevaluation.deleteMany({
        where: {
          tenant_id: scope.tenantId,
          vehicle_sale_id: saleId,
          status: VehicleTradeInRevaluationStatus.PROPOSED,
        },
      });
      await tx.vehicleTradeInRevaluation.create({
        data: {
          tenant_id: scope.tenantId,
          vehicle_sale_id: saleId,
          vehicle_purchase_id: purchase.id,
          old_value: purchase.purchase_price,
          new_value: newValue,
          reason: dto.reason.trim(),
          photos,
        },
      });
    });
    return this.getState(saleId);
  }

  /** A stored photo or signature of one revaluation. */
  async download(saleId: string, revaluationId: string, file: string) {
    const scope = await this.scope();
    await loadTradeInSale(this.prisma, scope, saleId);
    const row = await this.prisma.vehicleTradeInRevaluation.findFirst({
      where: {
        id: revaluationId,
        tenant_id: scope.tenantId,
        vehicle_sale_id: saleId,
      },
    });
    const stored = row ? storedFile(row, file) : null;
    if (!stored)
      throw new NotFoundException({
        code: 'VEHICLE_TRADE_IN_FILE_NOT_FOUND',
        message: 'File not found',
      });
    const object = await this.storage.getPdfStream({
      bucket: stored.bucket,
      key: stored.key,
    });
    return {
      stream: object.stream,
      filename: file,
      contentType: stored.content_type,
    };
  }
}

function photosOf(row: { photos: Prisma.JsonValue }): StoredFile[] {
  return row.photos as unknown as StoredFile[];
}

/** `signature`, or the number of a photo starting at 0. */
function storedFile(
  row: {
    photos: Prisma.JsonValue;
    signature_bucket: string | null;
    signature_key: string | null;
    signature_type: string | null;
  },
  file: string,
): StoredFile | null {
  if (file !== 'signature') return photosOf(row)[Number(file)] ?? null;
  const { signature_bucket: bucket, signature_key: key } = row;
  return bucket && key && row.signature_type
    ? { bucket, key, content_type: row.signature_type }
    : null;
}

function openAmount({ sale, purchase }: TradeInSaleState): string | null {
  return sale.status === VehicleSaleStatus.INVOICED &&
    sale.invoice &&
    !loanAmountMissing(purchase)
    ? computeInvoiceBalance(sale.invoice).outstanding.toFixed(2)
    : null;
}

function tradeInFacts(purchase: NonNullable<TradeInSaleState['purchase']>) {
  return {
    purchase_id: purchase.id,
    received: purchase.status === VehiclePurchaseStatus.RECEIVED,
    vehicle_label: `${purchase.year} ${purchase.make} ${purchase.model}`,
    value: purchase.purchase_price.toFixed(2),
    agreed_mileage: purchase.mileage,
    agreed_condition: purchase.agreed_condition,
    valid_until: purchase.valid_until?.toISOString().slice(0, 10) ?? null,
    arrival_mileage: purchase.arrival_mileage,
    arrival_condition: purchase.arrival_condition,
    mileage_difference: mileageDifference(
      purchase.mileage,
      purchase.arrival_mileage,
    ),
    loan_split: loanSplit(purchase, purchase.purchase_price),
  };
}
