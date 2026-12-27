import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  PartCancellationChannel,
  PartCancellationStatus,
  PartsReservationStatus,
  PurchaseOrderStatus,
  SalesPartCancelDecision,
  type Prisma,
} from '@prisma/client';
import type { DisplayLanguage } from '../../common/i18n/display-language.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { EmailProviderResolver } from '../../notifications/email/email-provider.resolver.js';
import { isPlainEmailAddress } from '../../notifications/email/email-address.js';
import { executeCreateRequisitionSheet } from '../../parts-requisition/parts-requisition-lifecycle.create.js';
import { recomputeRequisitionStatus } from '../../parts-requisition/parts-requisition.helpers.js';
import { TypstRenderer } from '../../pdf-typst/typst-renderer.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import type {
  AnswerPartCancellationDto,
  DecidePartCancellationDto,
  OnOrderPartDto,
  PartCancellationDto,
  PartCancellationRequestDraftDto,
  PartCancellationWishDto,
  RequestPartCancellationDto,
} from '../dto/part-cancellation.dto.js';
import { loadSettings } from '../order-file/order-file.loader.js';
import { deliverPurchaseEmail } from '../purchase-email.js';
import {
  lockPurchaseOrderHeader,
  lockPurchaseOrderItems,
} from '../purchase-lock.helpers.js';
import { PURCHASE_ORDER_SEND_ERROR_CODES as SEND_CODES } from '../purchase-order-send.constants.js';
import { removeOpenQuantity } from './part-cancellation.apply.js';
import { removeDraftLine } from './part-cancellation.draft-lines.js';
import {
  calendarDay,
  findItems,
  findWaitingLines,
  jobQuantity,
  loadCancellations,
  originOf,
  type CancellationItem,
  type Scope,
} from './part-cancellation.loader.js';
import { buildCancellationDocument } from './part-cancellation.document.js';
import {
  cancellationText,
  effectiveStatus,
  openQuantity,
  requestChannel,
  supplierKnows,
  type CancellationMessage,
} from './part-cancellation.rules.js';

type Tx = Prisma.TransactionClient;
type RowData = Omit<
  Prisma.PartCancellationUncheckedCreateInput,
  | 'tenant_id'
  | 'purchase_order_id'
  | 'purchase_order_item_id'
  | 'sku'
  | 'part_name'
>;

const nothingOpen = () =>
  new ConflictException({
    code: 'PART_CANCELLATION_NOTHING_OPEN',
    message: 'There is nothing open to decide. Please reload.',
  });

const arrived = () =>
  new ConflictException({
    code: 'PART_CANCELLATION_ARRIVED',
    message: 'The goods already arrived.',
  });

const jobNotWaiting = () =>
  new ConflictException({
    code: 'PART_CANCELLATION_JOB_NOT_WAITING',
    message: 'This job does not wait for the part any more.',
  });

const costs = (dto: { costAmount?: number; costNote?: string }) => ({
  ...(dto.costAmount === undefined ? {} : { cost_amount: dto.costAmount }),
  ...(dto.costNote?.trim() ? { cost_note: dto.costNote.trim() } : {}),
});

/** AUT-4593: what happens to a part that is on order but no longer needed, and what the supplier is told. */
@Injectable()
export class PartCancellationService {
  private readonly logger = new Logger(PartCancellationService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
    private readonly typst: TypstRenderer,
    private readonly providers: EmailProviderResolver,
  ) {}

  async list(purchaseOrderId?: string): Promise<PartCancellationDto[]> {
    return loadCancellations(this.prisma, await this.scope(), purchaseOrderId);
  }

  /** The parts still on order for a job, a part line or a customer order: shown before it is cancelled. */
  async onOrder(filter: {
    workshopOrderId?: string;
    workshopLineItemIds?: string[];
    salesOrderId?: string;
  }): Promise<OnOrderPartDto[]> {
    const where: Prisma.PurchaseOrderItemWhereInput = filter.salesOrderId
      ? { sales_order_id: filter.salesOrderId, sales_cancel_decision: null }
      : {
          parts_reservation: {
            status: { not: PartsReservationStatus.CANCELLED },
            workshop_task_line_item: filter.workshopOrderId
              ? {
                  workshop_task: {
                    workshop_order_id: filter.workshopOrderId,
                  },
                }
              : { id: { in: filter.workshopLineItemIds ?? [] } },
          },
        };
    const items = await findItems(this.prisma, await this.scope(), where);
    return items.flatMap((item) => {
      const open = openQuantity(item);
      if (open.lte(0)) return [];
      const order = item.purchase_order;
      const partial = item.quantity_received.gt(0);
      return [
        {
          purchaseOrderItemId: item.id,
          workshopLineItemId:
            item.parts_reservation?.workshop_task_line_item.id ?? null,
          salesOrderItemId: item.sales_order_item_id,
          partName: item.catalog_item.name,
          sku: item.catalog_item.sku,
          vendorName: order.vendor.name,
          state: !supplierKnows(order)
            ? ('DRAFT' as const)
            : partial
              ? ('PARTIAL' as const)
              : ('ORDERED' as const),
          expectedDate: calendarDay(order.expected_delivery_date),
          quantity: open.toString(),
          unit: item.catalog_item.unit,
        },
      ];
    });
  }

  /** "Teil bitte abbestellen" or "egal": a hint for the parts department, nothing is sent. */
  async wish(dto: PartCancellationWishDto): Promise<void> {
    const scope = await this.scope();
    await this.prisma.$transaction(async (tx) => {
      const items = await findItems(tx, scope, {
        id: { in: dto.purchaseOrderItemIds },
      });
      for (const item of items) {
        await tx.partCancellation.upsert({
          where: this.rowKey(scope.tenantId, item.id),
          create: { ...this.rowBase(scope, item), wish: dto.wish },
          update: { wish: dto.wish },
        });
      }
    });
  }

  async requestDraft(
    itemId: string,
    language: DisplayLanguage,
  ): Promise<PartCancellationRequestDraftDto> {
    const scope = await this.scope();
    const item = await this.item(this.prisma, scope, itemId);
    const message = await this.message(scope, item);
    const settings = await loadSettings(
      this.prisma,
      scope.tenantId,
      item.purchase_order.vendor_id,
    );
    const setting =
      settings.find((s) => s.brand_id === item.catalog_item.brand_id) ??
      settings.find((s) => s.brand_id === null);
    const email = item.purchase_order.vendor.email;
    return {
      channel: requestChannel(setting?.method, email),
      recipientEmail: email,
      text: cancellationText(message, language).text,
      waitingJobs: originOf(item).abandoned
        ? (await findWaitingLines(this.prisma, scope, item)).map(
            ({ workshopTaskLineItemId, orderNumber }) => ({
              workshopTaskLineItemId,
              orderNumber,
            }),
          )
        : [],
    };
  }

  /** "Storno angefragt". The goods stay expected until the supplier answers. */
  async request(
    itemId: string,
    dto: RequestPartCancellationDto,
  ): Promise<void> {
    const scope = await this.scope();
    const item = await this.item(this.prisma, scope, itemId);
    if (!supplierKnows(item.purchase_order)) {
      // A draft the supplier never saw is changed at once, without a message.
      await this.prisma.$transaction((tx) =>
        removeDraftLine(tx, scope.tenantId, scope.siteId, {
          id: item.id,
          orderId: item.purchase_order_id,
        }),
      );
      return;
    }
    const contact = dto.contactName?.trim() || null;
    if (dto.channel === PartCancellationChannel.PHONE && !contact) {
      throw new BadRequestException({
        code: 'PART_CANCELLATION_CONTACT_REQUIRED',
        message: 'Enter who you spoke with.',
      });
    }
    await this.assertNotYetRequested(this.prisma, scope, item);
    if (dto.channel === PartCancellationChannel.EMAIL) {
      await this.email(scope, item, dto);
    }
    await this.prisma.$transaction(async (tx) => {
      const locked = await this.lockedItem(tx, scope, item);
      await this.assertNotYetRequested(tx, scope, locked);
      await this.save(tx, scope, locked, {
        status: PartCancellationStatus.REQUESTED,
        quantity: openQuantity(locked),
        channel: dto.channel,
        contact_name:
          dto.channel === PartCancellationChannel.PHONE ? contact : null,
        requested_at: new Date(),
        reason: dto.reason?.trim() || null,
        acknowledged_at: null,
        ...costs(dto),
      });
      await this.closeCounterLine(
        tx,
        scope,
        locked,
        SalesPartCancelDecision.CANCEL_ORDER,
      );
    });
  }

  async answer(itemId: string, dto: AnswerPartCancellationDto): Promise<void> {
    const scope = await this.scope();
    const item = await this.item(this.prisma, scope, itemId);
    await this.prisma.$transaction(async (tx) => {
      const locked = await this.lockedItem(tx, scope, item);
      const row = await this.row(tx, scope, locked.id);
      if (row?.status !== PartCancellationStatus.REQUESTED) {
        throw nothingOpen();
      }
      const open = openQuantity(locked);
      if (open.lte(0)) throw arrived();
      await this.save(tx, scope, locked, {
        status:
          dto.answer === 'CONFIRMED'
            ? PartCancellationStatus.CONFIRMED
            : PartCancellationStatus.REFUSED,
        // Part of it may have arrived since the request.
        quantity: open,
        answered_at: new Date(),
        ...costs(dto),
      });
      if (dto.answer === 'CONFIRMED') {
        await removeOpenQuantity(
          tx,
          scope,
          locked,
          dto.complaintForBilledGoods === true,
        );
      }
    });
  }

  async decide(itemId: string, dto: DecidePartCancellationDto): Promise<void> {
    const scope = await this.scope();
    if (dto.decision === 'ACKNOWLEDGE') {
      return this.acknowledge(scope, itemId);
    }
    const item = await this.item(this.prisma, scope, itemId);
    await this.prisma.$transaction(async (tx) => {
      // The new job's slice first: tasks and lines are locked before the order header, as when ordering.
      const slice =
        dto.decision === 'REASSIGN'
          ? await this.createSlice(tx, scope, item, dto.workshopTaskLineItemId)
          : null;
      const locked = await this.lockedItem(tx, scope, item);
      const row = await this.row(tx, scope, locked.id);
      const { abandoned } = originOf(locked);
      const undecided =
        effectiveStatus(row?.status, abandoned) === PartCancellationStatus.OPEN;
      if (!undecided || !abandoned) throw nothingOpen();
      if (openQuantity(locked).lte(0)) throw arrived();
      if (slice) await this.reassign(tx, scope, locked, slice);
      const status = {
        KEEP_STOCK: PartCancellationStatus.KEEP_STOCK,
        RETURN_AFTER_ARRIVAL: PartCancellationStatus.RETURN_AFTER_ARRIVAL,
        REASSIGN: PartCancellationStatus.REASSIGNED,
      }[dto.decision as 'KEEP_STOCK' | 'RETURN_AFTER_ARRIVAL' | 'REASSIGN'];
      await this.save(tx, scope, locked, {
        status,
        quantity: openQuantity(locked),
        acknowledged_at: null,
      });
      await this.closeCounterLine(
        tx,
        scope,
        locked,
        dto.decision === 'RETURN_AFTER_ARRIVAL'
          ? SalesPartCancelDecision.RETURN_TO_VENDOR
          : SalesPartCancelDecision.KEEP_STOCK,
      );
    });
  }

  private async acknowledge(scope: Scope, itemId: string): Promise<void> {
    const updated = await this.prisma.partCancellation.updateMany({
      where: {
        tenant_id: scope.tenantId,
        purchase_order_item_id: itemId,
        purchase_order: { site_id: scope.siteId },
        status: {
          in: [
            PartCancellationStatus.REQUESTED,
            PartCancellationStatus.REFUSED,
            PartCancellationStatus.RETURN_AFTER_ARRIVAL,
          ],
        },
        acknowledged_at: null,
      },
      data: { acknowledged_at: new Date() },
    });
    if (updated.count !== 1) throw nothingOpen();
  }

  /** A requisition slice for the waiting job, as ordering its shortage would raise it. */
  private async createSlice(
    tx: Tx,
    scope: Scope,
    item: CancellationItem,
    lineId: string | undefined,
  ): Promise<{ reservationId: string; requisitionId: string }> {
    const lines = await findWaitingLines(tx, scope, item);
    const line = lines.find((l) => l.workshopTaskLineItemId === lineId);
    if (!line) throw jobNotWaiting();
    const sheet = await executeCreateRequisitionSheet(
      tx,
      scope.tenantId,
      scope.siteId,
      {
        vehicleMakeBrandId: line.makeBrandId ?? undefined,
        items: [
          {
            workshopTaskLineItemId: line.workshopTaskLineItemId,
            quantity: jobQuantity(item).toNumber(),
          },
        ],
      },
    );
    return {
      reservationId: sheet.lines[0].reservationId,
      requisitionId: sheet.id,
    };
  }

  /** The line leaves the old job and waits for the new one; its receipt then goes into that job's box. */
  private async reassign(
    tx: Tx,
    scope: Scope,
    item: CancellationItem,
    slice: { reservationId: string; requisitionId: string },
  ): Promise<void> {
    // Partly delivered meanwhile: the slice would ask for more than is still coming.
    if (item.quantity_received.gt(0)) throw jobNotWaiting();
    if (item.parts_reservation) {
      await tx.partsReservation.updateMany({
        where: { tenant_id: scope.tenantId, id: item.parts_reservation.id },
        data: { purchase_order_item_id: null },
      });
    }
    const linked = await tx.partsReservation.updateMany({
      where: {
        tenant_id: scope.tenantId,
        id: slice.reservationId,
        purchase_order_item_id: null,
      },
      data: {
        purchase_order_item_id: item.id,
        ...(item.purchase_order.status === PurchaseOrderStatus.DRAFT
          ? {}
          : { status: PartsReservationStatus.ORDERED }),
      },
    });
    if (linked.count !== 1) throw jobNotWaiting();
    await recomputeRequisitionStatus(tx, scope.tenantId, slice.requisitionId);
  }

  /** The sales page asks about the same line; once decided here it must not ask again. */
  private async closeCounterLine(
    tx: Tx,
    scope: Scope,
    item: CancellationItem,
    decision: SalesPartCancelDecision,
  ): Promise<void> {
    if (!item.sales_order || !originOf(item).abandoned) return;
    await tx.purchaseOrderItem.updateMany({
      where: {
        id: item.id,
        tenant_id: scope.tenantId,
        sales_cancel_decision: null,
      },
      data: {
        sales_cancel_decision: decision,
        sales_cancel_decided_at: new Date(),
      },
    });
  }

  private async email(
    scope: Scope,
    item: CancellationItem,
    dto: RequestPartCancellationDto,
  ): Promise<void> {
    const recipient = (
      dto.recipientEmail ??
      item.purchase_order.vendor.email ??
      ''
    ).trim();
    if (!isPlainEmailAddress(recipient)) {
      throw new BadRequestException({
        code: SEND_CODES.PURCHASE_ORDER_RECIPIENT_INVALID,
        message: 'The recipient e-mail address is missing or invalid.',
      });
    }
    const language = dto.language ?? 'de';
    const message = await this.message(scope, item);
    const pdf = await this.typst.render({
      tenantId: scope.tenantId,
      ...buildCancellationDocument(scope.tenantId, message, language),
    });
    const buyer = await this.buyer(scope);
    await deliverPurchaseEmail(this.providers, this.logger, {
      recipient,
      buyer,
      ...cancellationText(message, language),
      tag: 'purchase-order-cancellation',
      attachment: {
        filename: `Storno-${message.orderNumber}.pdf`,
        content: pdf,
      },
      idempotencyKey: `po-cancel-${item.id}-${Date.now()}`,
    });
  }

  private async buyer(
    scope: Scope,
  ): Promise<{ name: string; email: string | null }> {
    const site = await this.prisma.site.findFirst({
      where: { id: scope.siteId, tenant_id: scope.tenantId },
      select: {
        name: true,
        legal_entity: { select: { name: true, email: true } },
      },
    });
    return {
      name: site?.legal_entity.name ?? site?.name ?? '',
      email: site?.legal_entity.email ?? null,
    };
  }

  private async message(
    scope: Scope,
    item: CancellationItem,
  ): Promise<CancellationMessage> {
    return {
      orderNumber: item.purchase_order.order_number,
      vendorName: item.purchase_order.vendor.name,
      buyerName: (await this.buyer(scope)).name,
      sku: item.catalog_item.sku,
      partName: item.catalog_item.name,
      quantity: openQuantity(item).toString(),
      unit: item.catalog_item.unit,
    };
  }

  private async item(
    db: Tx,
    scope: Scope,
    itemId: string,
  ): Promise<CancellationItem> {
    const [item] = await findItems(db, scope, { id: itemId });
    if (!item) throw new NotFoundException('Purchase order item not found');
    if (openQuantity(item).lte(0)) throw arrived();
    return item;
  }

  private async lockedItem(
    tx: Tx,
    scope: Scope,
    item: CancellationItem,
  ): Promise<CancellationItem> {
    await lockPurchaseOrderHeader(tx, scope.tenantId, item.purchase_order_id);
    await lockPurchaseOrderItems(tx, scope.tenantId, [item.id]);
    return this.item(tx, scope, item.id);
  }

  private async assertNotYetRequested(
    db: Tx,
    scope: Scope,
    item: CancellationItem,
  ): Promise<void> {
    const row = await this.row(db, scope, item.id);
    const status = effectiveStatus(row?.status, originOf(item).abandoned);
    if (status !== PartCancellationStatus.OPEN) {
      throw nothingOpen();
    }
  }

  private row(db: Tx, scope: Scope, itemId: string) {
    return db.partCancellation.findFirst({
      where: { tenant_id: scope.tenantId, purchase_order_item_id: itemId },
    });
  }

  private rowKey(tenantId: string, itemId: string) {
    return {
      tenant_id_purchase_order_item_id: {
        tenant_id: tenantId,
        purchase_order_item_id: itemId,
      },
    };
  }

  private rowBase(scope: Scope, item: CancellationItem) {
    return {
      tenant_id: scope.tenantId,
      purchase_order_id: item.purchase_order_id,
      purchase_order_item_id: item.id,
      sku: item.catalog_item.sku,
      part_name: item.catalog_item.name,
      quantity: openQuantity(item),
    };
  }

  private async save(
    tx: Tx,
    scope: Scope,
    item: CancellationItem,
    data: RowData,
  ): Promise<void> {
    await tx.partCancellation.upsert({
      where: this.rowKey(scope.tenantId, item.id),
      create: { ...this.rowBase(scope, item), ...data },
      update: data,
    });
  }

  private async scope(): Promise<Scope> {
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    return { tenantId, siteId };
  }
}
