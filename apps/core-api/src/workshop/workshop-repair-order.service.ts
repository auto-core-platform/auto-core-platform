import { createHash } from 'node:crypto';
import {
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import {
  AuditLogAction,
  Prisma,
  RepairOrderRequirement,
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
  WorkshopRepairOrderChannel,
  WorkshopRepairOrderPriceMode,
  WorkshopRepairOrderStatus,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { resolvePdfStorageBucket } from '../common/pdf/pdf-bucket.js';
import { PdfStorage } from '../common/pdf/pdf-storage.js';
import { statutoryRetainUntil } from '../common/retention/statutory-retention.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { DocumentBrandingAssetStorage } from '../document-branding/document-branding-asset-storage.js';
import { resolveLegalEntityBrandingAndLogo } from '../invoices/invoice-pdf-branding.helpers.js';
import { getErrorCode } from '../invoices/invoice-pdf-archive.helpers.js';
import { hashCanonicalJson } from '../invoices/invoice-snapshot-hash.js';
import { canReadCustomerData } from '../permissions/customer-read-access.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  assertPurchaseDocument,
  detectPurchaseDocumentType,
  purchaseDocumentSha256,
  sanitizePurchaseDocumentFilename,
} from '../purchase/purchase-invoice-document.helpers.js';
import { lockSitesAndAssertActive } from '../site/document-retarget.helpers.js';
import type {
  PrintRepairOrderDto,
  RepairOrderScanDto,
  RepairOrderStateDto,
  RepairOrderWaiverDto,
  SignRepairOrderDto,
} from './dto/workshop-repair-order.dto.js';
import { reencodeCheckInSignaturePng } from './workshop-check-in-signature-upload.js';
import { assertOrderInSite } from './workshop-check-in-order.helpers.js';
import {
  findActorUserId,
  resolveEstimateScope,
  type EstimateScope,
} from './workshop-estimate-scope.js';
import {
  INTAKE_VALUES_AUDIT_ENTITY,
  INTAKE_VALUES_AUDIT_SOURCE,
} from './workshop-intake-values.helpers.js';
import { isOrderEditable } from './workshop-order.helpers.js';
import { lockWorkshopRows } from './workshop-task.helpers.js';
import { WorkshopPdfRenderer } from './workshop-pdf.renderer.js';
import {
  buildRepairOrderSnapshot,
  dayInTimeZone,
  loadRepairOrderOrder,
  repairOrderContentHash,
  type RepairOrderOrder,
  type RepairOrderSnapshot,
} from './workshop-repair-order.content.js';
import {
  repairOrderAlreadySignedException,
  repairOrderCancelledException,
  repairOrderContentChangedException,
  repairOrderForbiddenException,
  repairOrderInternalException,
  repairOrderLimitRequiredException,
  repairOrderNoLinesException,
  repairOrderSignatureInvalidException,
  REPAIR_ORDER_ERROR_CODES,
} from './workshop-repair-order.errors.js';
import {
  hasApprovedEstimate,
  hasStartedWork,
} from './workshop-repair-order.gate.js';
import {
  buildRepairOrderState,
  REPAIR_ORDER_ROW_SELECT,
} from './workshop-repair-order.state.js';

const PNG_PREFIX = 'data:image/png;base64,';

export type RepairOrderUpload =
  { originalname?: string; buffer?: Buffer } | undefined;

type Scope = EstimateScope & { orderId: string };

const sha256 = (bytes: Buffer) =>
  createHash('sha256').update(bytes).digest('hex');

/** The limit the customer agreed to, or null for the modes without one. */
function agreedLimit(dto: PrintRepairOrderDto): number | null {
  return dto.priceMode === WorkshopRepairOrderPriceMode.UPPER_LIMIT
    ? (dto.upperLimitCents ?? null)
    : null;
}

/** Internal and cancelled orders take no repair order, and the price choice must fit the order. */
export function assertRepairOrderChoice(
  order: RepairOrderOrder,
  dto: PrintRepairOrderDto,
): void {
  if (order.purpose === WorkshopOrderPurpose.STOCK_PREP) {
    throw repairOrderInternalException();
  }
  if (order.status === WorkshopOrderStatus.CANCELLED) {
    throw repairOrderCancelledException();
  }
  if (
    dto.priceMode === WorkshopRepairOrderPriceMode.LINES &&
    order.content.linesTotalGrossCents === null
  ) {
    throw repairOrderNoLinesException();
  }
  if (
    dto.priceMode === WorkshopRepairOrderPriceMode.UPPER_LIMIT &&
    !dto.upperLimitCents
  ) {
    throw repairOrderLimitRequiredException();
  }
}

function toSnapshot(
  order: RepairOrderOrder,
  dto: PrintRepairOrderDto,
): RepairOrderSnapshot {
  return buildRepairOrderSnapshot(order, {
    locale: dto.locale,
    priceMode: dto.priceMode,
    upperLimitCents: agreedLimit(dto),
    wishedDate: dto.wishedDate ?? null,
  });
}

/**
 * AUT-4909: the repair order the customer signs at drop-off. A row is never edited: its content and PDF are frozen
 * when it is created, and a new signature is a new row.
 */
@Injectable()
export class WorkshopRepairOrderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly renderer: WorkshopPdfRenderer,
    private readonly storage: PdfStorage,
    private readonly auditService: AuditService,
    @Inject(PermissionResolver)
    private readonly permissionResolver?: PermissionResolver,
    @Optional() private readonly brandingStorage?: DocumentBrandingAssetStorage,
  ) {}

  async getState(orderId: string): Promise<RepairOrderStateDto> {
    const scope = await this.scope(orderId);
    const order = await loadRepairOrderOrder(this.prisma, scope);
    const ref = { tenantId: scope.tenantId, orderId };
    const [entity, rows, approvedEstimate, workStarted, waiver] =
      await Promise.all([
        order.legalEntityId
          ? this.prisma.legalEntity.findFirst({
              where: { tenant_id: scope.tenantId, id: order.legalEntityId },
              select: { repair_order_requirement: true },
            })
          : null,
        this.prisma.workshopRepairOrder.findMany({
          where: { tenant_id: scope.tenantId, workshop_order_id: orderId },
          orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
          select: REPAIR_ORDER_ROW_SELECT,
        }),
        hasApprovedEstimate(this.prisma, ref),
        hasStartedWork(this.prisma, ref),
        this.loadWaiver(scope),
      ]);
    return buildRepairOrderState({
      order,
      requirement:
        entity?.repair_order_requirement ?? RepairOrderRequirement.REMIND,
      rows,
      approvedEstimate,
      workStarted,
      waiver,
      canReadCustomer: await this.canReadCustomer(),
    });
  }

  async sign(
    orderId: string,
    dto: SignRepairOrderDto,
  ): Promise<{ id: string }> {
    await this.assertReadsCustomer();
    const scope = await this.scope(orderId);
    const order = await loadRepairOrderOrder(this.prisma, scope);
    assertRepairOrderChoice(order, dto);
    this.assertSameContent(order, dto.contentSha256);
    const png = await this.decodeSignature(dto.signature);
    const signedAt = new Date();
    const snapshot = toSnapshot(order, dto);
    const pdf = await this.render(scope, order, snapshot, signedAt, {
      png,
      signedByName: dto.signedByName,
    });
    const retainUntil = await this.retainUntil(scope.tenantId, order, signedAt);
    return this.prisma.$transaction(async (tx) => {
      // The order may have changed while the PDF rendered; the row lock holds it still from here.
      const current = await this.lockOrder(tx, scope);
      this.assertSameContent(current, dto.contentSha256);
      assertRepairOrderChoice(current, dto);
      const row = await this.createRow(tx, scope, snapshot, pdf, {
        status: WorkshopRepairOrderStatus.SIGNED,
        channel: dto.channel,
        signed_by_name: dto.signedByName,
        signed_at: signedAt,
        retain_until: retainUntil,
      });
      await this.writeLimit(
        tx,
        scope,
        current,
        snapshot.price.upper_limit_cents,
      );
      return row;
    });
  }

  /** The unsigned sheet for signing on paper. The upper limit counts only once it is signed. */
  async print(
    orderId: string,
    dto: PrintRepairOrderDto,
  ): Promise<{ id: string }> {
    await this.assertReadsCustomer();
    const scope = await this.scope(orderId);
    const order = await loadRepairOrderOrder(this.prisma, scope);
    assertRepairOrderChoice(order, dto);
    const snapshot = toSnapshot(order, dto);
    const pdf = await this.render(scope, order, snapshot, new Date(), null);
    return this.prisma.$transaction(async (tx) => {
      // A party change drops the printed sheets; one rendered before it must not be filed after it.
      const current = await this.lockOrder(tx, scope);
      this.assertSameContent(current, repairOrderContentHash(order.content));
      assertRepairOrderChoice(current, dto);
      return this.createRow(tx, scope, snapshot, pdf, {
        status: WorkshopRepairOrderStatus.PRINTED,
        channel: WorkshopRepairOrderChannel.PAPER,
      });
    });
  }

  /** The signed paper comes back: PRINTED becomes SIGNED once. */
  async uploadScan(
    orderId: string,
    id: string,
    dto: RepairOrderScanDto,
    file: RepairOrderUpload,
  ): Promise<{ id: string }> {
    await this.assertReadsCustomer();
    const scope = await this.scope(orderId);
    const row = await this.findRow(scope, id, {
      status: true,
      upper_limit_cents: true,
      created_at: true,
      snapshot_json: true,
    });
    if (row.status === WorkshopRepairOrderStatus.SIGNED) {
      throw repairOrderAlreadySignedException();
    }
    const order = await loadRepairOrderOrder(this.prisma, scope);
    const scan = await this.storeScan(scope, id, file);
    const signedAt = new Date();
    const retainUntil = await this.retainUntil(scope.tenantId, order, signedAt);
    await this.prisma.$transaction(async (tx) => {
      const current = await this.lockOrder(tx, scope);
      const moved = await tx.workshopRepairOrder.updateMany({
        where: {
          tenant_id: scope.tenantId,
          id,
          workshop_order_id: orderId,
          status: WorkshopRepairOrderStatus.PRINTED,
        },
        data: {
          status: WorkshopRepairOrderStatus.SIGNED,
          signed_by_name: dto.signedByName,
          signed_at: signedAt,
          retain_until: retainUntil,
          ...scan,
        },
      });
      if (moved.count === 0) throw repairOrderAlreadySignedException();
      // The sheet is filed as evidence either way; an outdated one leaves the limit alone.
      if (await this.isSheetOutdated(tx, scope, id, row, current)) return;
      await this.writeLimit(tx, scope, current, row.upper_limit_cents);
    });
    return { id };
  }

  async waive(
    orderId: string,
    dto: RepairOrderWaiverDto,
  ): Promise<RepairOrderStateDto> {
    const scope = await this.scope(orderId);
    const { tenantId, siteId } = scope;
    const userId = await findActorUserId({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      tenantId,
    });
    await this.prisma.$transaction(async (tx) => {
      const order = await this.lockOrder(tx, scope);
      if (order.purpose === WorkshopOrderPurpose.STOCK_PREP) {
        throw repairOrderInternalException();
      }
      if (order.status === WorkshopOrderStatus.CANCELLED) {
        throw repairOrderCancelledException();
      }
      await tx.workshopOrder.updateMany({
        where: { id: orderId, tenant_id: tenantId, site_id: siteId },
        data: {
          repair_order_waiver_reason: dto.reason,
          repair_order_waived_at: new Date(),
          repair_order_waived_by_user_id: userId,
        },
      });
    });
    return this.getState(orderId);
  }

  async getPdf(orderId: string, id: string) {
    await this.assertReadsCustomer();
    const scope = await this.scope(orderId);
    const row = await this.findRow(scope, id, {
      pdf: true,
      snapshot_json: true,
    });
    const snapshot = row.snapshot_json as unknown as RepairOrderSnapshot;
    const prefix =
      snapshot.locale === 'de' ? 'reparaturauftrag' : 'repair-order';
    const number = snapshot.order_number.replace(/[^A-Za-z0-9._-]/g, '_');
    return {
      filename: `${prefix}-${number}.pdf`,
      pdf: Buffer.from(row.pdf),
    };
  }

  async getScan(orderId: string, id: string) {
    await this.assertReadsCustomer();
    const scope = await this.scope(orderId);
    const row = await this.findRow(scope, id, {
      scan_storage_bucket: true,
      scan_storage_key: true,
      scan_filename: true,
      scan_content_type: true,
    });
    if (!row.scan_storage_key) {
      throw new NotFoundException('This repair order has no scan.');
    }
    const object = await this.storage.getPdfStream({
      bucket: row.scan_storage_bucket ?? undefined,
      key: row.scan_storage_key,
    });
    return {
      stream: object.stream,
      filename: row.scan_filename ?? 'document',
      contentType: row.scan_content_type ?? 'application/octet-stream',
    };
  }

  /** Role, tenant, site and order, as for the check-in; another site's order is a 404. */
  private async scope(orderId: string): Promise<Scope> {
    const { tenantId, siteId } = await resolveEstimateScope({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      siteContext: this.siteContext,
    });
    await assertOrderInSite(this.prisma, tenantId, siteId, orderId);
    return { tenantId, siteId, orderId };
  }

  private canReadCustomer(): Promise<boolean> {
    return canReadCustomerData(this.tenantContext, this.permissionResolver);
  }

  /** Every document names the customer, so it takes the right to read customer data. */
  private async assertReadsCustomer(): Promise<void> {
    if (!(await this.canReadCustomer())) throw repairOrderForbiddenException();
  }

  private assertSameContent(order: RepairOrderOrder, hash: string): void {
    if (repairOrderContentHash(order.content) !== hash) {
      throw repairOrderContentChangedException();
    }
  }

  private async lockOrder(
    tx: Prisma.TransactionClient,
    scope: Scope,
  ): Promise<RepairOrderOrder> {
    await lockSitesAndAssertActive(tx, scope.tenantId, [scope.siteId]);
    await lockWorkshopRows({
      tx,
      tableName: 'workshop_orders',
      tenantId: scope.tenantId,
      ids: [scope.orderId],
    });
    return loadRepairOrderOrder(tx, scope);
  }

  private async createRow(
    db: Pick<Prisma.TransactionClient, 'workshopRepairOrder'>,
    scope: Scope,
    snapshot: RepairOrderSnapshot,
    pdf: Buffer,
    signature: Pick<
      Prisma.WorkshopRepairOrderUncheckedCreateInput,
      'status' | 'channel' | 'signed_by_name' | 'signed_at' | 'retain_until'
    >,
  ): Promise<{ id: string }> {
    return db.workshopRepairOrder.create({
      data: {
        tenant_id: scope.tenantId,
        workshop_order_id: scope.orderId,
        locale: snapshot.locale,
        price_mode: snapshot.price.mode,
        upper_limit_cents: snapshot.price.upper_limit_cents,
        terms_version: snapshot.terms?.version ?? null,
        snapshot_json: snapshot,
        content_sha256: hashCanonicalJson(snapshot),
        pdf: new Uint8Array(pdf),
        pdf_sha256: sha256(pdf),
        created_by_user_id: await findActorUserId({
          prisma: this.prisma,
          tenantContext: this.tenantContext,
          tenantId: scope.tenantId,
        }),
        ...signature,
      },
      select: { id: true },
    });
  }

  /**
   * True when something was agreed after the sheet was printed: a newer repair order is signed, or the limit was
   * changed by anything but an older sheet's scan.
   */
  private async isSheetOutdated(
    tx: Prisma.TransactionClient,
    scope: Scope,
    id: string,
    sheet: { created_at: Date; snapshot_json: Prisma.JsonValue },
    order: RepairOrderOrder,
  ): Promise<boolean> {
    const others = await tx.workshopRepairOrder.findMany({
      where: {
        tenant_id: scope.tenantId,
        workshop_order_id: scope.orderId,
        status: WorkshopRepairOrderStatus.SIGNED,
        id: { not: id },
      },
      select: { created_at: true, signed_at: true, upper_limit_cents: true },
    });
    if (others.some((other) => other.created_at > sheet.created_at)) {
      return true;
    }
    const printed = sheet.snapshot_json as unknown as RepairOrderSnapshot;
    if (order.approvalLimitCents === printed.order_limit_cents) return false;
    return !others.some(
      (other) =>
        other.upper_limit_cents === order.approvalLimitCents &&
        other.signed_at !== null &&
        other.signed_at > sheet.created_at,
    );
  }

  /**
   * The signed upper limit is the order's approval limit; there is no second one. The change goes into the order's
   * intake value history, and an order whose values are locked keeps its limit.
   */
  private async writeLimit(
    tx: Prisma.TransactionClient,
    scope: Scope,
    order: RepairOrderOrder,
    limitCents: number | null,
  ): Promise<void> {
    if (limitCents === null || limitCents === order.approvalLimitCents) return;
    if (!isOrderEditable(order)) return;
    await tx.workshopOrder.updateMany({
      where: {
        id: scope.orderId,
        tenant_id: scope.tenantId,
        site_id: scope.siteId,
      },
      data: { approval_limit_cents: limitCents },
    });
    await this.auditService.recordTenantMutation(
      {
        entityType: INTAKE_VALUES_AUDIT_ENTITY,
        entityId: scope.orderId,
        action: AuditLogAction.UPDATE,
        source: INTAKE_VALUES_AUDIT_SOURCE,
        before: { approval_limit_cents: order.approvalLimitCents },
        after: { approval_limit_cents: limitCents },
      },
      tx,
    );
  }

  private async findRow<S extends Prisma.WorkshopRepairOrderSelect>(
    scope: Scope,
    id: string,
    select: S,
  ): Promise<Prisma.WorkshopRepairOrderGetPayload<{ select: S }>> {
    const row = await this.prisma.workshopRepairOrder.findFirst({
      where: {
        tenant_id: scope.tenantId,
        workshop_order_id: scope.orderId,
        id,
      },
      select,
    });
    if (!row) throw new NotFoundException('Repair order not found');
    return row;
  }

  private async loadWaiver(
    scope: Scope,
  ): Promise<RepairOrderStateDto['waiver']> {
    const order = await this.prisma.workshopOrder.findFirst({
      where: {
        id: scope.orderId,
        tenant_id: scope.tenantId,
        site_id: scope.siteId,
      },
      select: {
        repair_order_waiver_reason: true,
        repair_order_waived_at: true,
        repair_order_waived_by_user_id: true,
      },
    });
    if (!order?.repair_order_waived_at) return null;
    const user = order.repair_order_waived_by_user_id
      ? await this.prisma.user.findFirst({
          where: { id: order.repair_order_waived_by_user_id },
          select: { firstName: true, lastName: true, email: true },
        })
      : null;
    const name = [user?.firstName, user?.lastName].filter(Boolean).join(' ');
    return {
      reason: order.repair_order_waiver_reason,
      at: order.repair_order_waived_at,
      byName: name || user?.email || null,
    };
  }

  private async decodeSignature(dataUrl: string): Promise<Buffer> {
    if (!dataUrl.startsWith(PNG_PREFIX)) {
      throw repairOrderSignatureInvalidException();
    }
    try {
      return await reencodeCheckInSignaturePng(
        Buffer.from(dataUrl.slice(PNG_PREFIX.length), 'base64'),
      );
    } catch {
      throw repairOrderSignatureInvalidException();
    }
  }

  private async render(
    scope: Scope,
    order: RepairOrderOrder,
    snapshot: RepairOrderSnapshot,
    issuedAt: Date,
    signature: { png: Buffer; signedByName: string } | null,
  ): Promise<Buffer> {
    const branding = await resolveLegalEntityBrandingAndLogo(
      this.prisma,
      this.brandingStorage,
      scope.tenantId,
      order.legalEntityId,
    );
    return this.renderer.renderRepairOrder({
      tenantId: scope.tenantId,
      snapshot,
      signature,
      issuedAt,
      ...branding,
    });
  }

  /** ADR-0059: kept as a business letter, counted from the signing day. */
  private async retainUntil(
    tenantId: string,
    order: RepairOrderOrder,
    signedAt: Date,
  ): Promise<Date> {
    const entity = order.legalEntityId
      ? await this.prisma.legalEntity.findFirst({
          where: { tenant_id: tenantId, id: order.legalEntityId },
          select: { country_iso: true },
        })
      : null;
    const day = statutoryRetainUntil(
      dayInTimeZone(signedAt, order.timeZone),
      'BUSINESS_LETTER',
      entity?.country_iso ?? null,
    );
    return new Date(`${day}T00:00:00.000Z`);
  }

  private async storeScan(scope: Scope, id: string, file: RepairOrderUpload) {
    const body = file?.buffer;
    assertPurchaseDocument(body);
    const type = detectPurchaseDocumentType(body);
    if (!type) {
      throw new UnsupportedMediaTypeException({
        code: REPAIR_ORDER_ERROR_CODES.SCAN_TYPE,
        message: 'Only PDF, JPG and PNG files are allowed',
      });
    }
    const hash = purchaseDocumentSha256(body);
    const key = `tenants/${scope.tenantId}/orders/${scope.orderId}/repair-order/${id}/scan-${hash}.${type.extension}`;
    try {
      await this.storage.publishImmutableObject({
        key,
        body,
        contentType: type.contentType,
        customMetadata: {
          tenant_id: scope.tenantId,
          workshop_order_id: scope.orderId,
          document_kind: 'WORKSHOP_REPAIR_ORDER_SCAN',
        },
      });
    } catch (error) {
      // Same bytes uploaded before: the content-addressed object already exists.
      if (getErrorCode(error) !== 412) throw error;
    }
    return {
      scan_storage_bucket: resolvePdfStorageBucket(),
      scan_storage_key: key,
      scan_sha256: hash,
      scan_content_type: type.contentType,
      // multer reads the multipart filename as latin1
      scan_filename: sanitizePurchaseDocumentFilename(
        file?.originalname
          ? Buffer.from(file.originalname, 'latin1').toString('utf8')
          : undefined,
        type.extension,
      ),
    };
  }
}
