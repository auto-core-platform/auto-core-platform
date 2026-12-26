import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
} from '@nestjs/common';
import {
  OrderMethod,
  PartCancelMethod,
  PartCancelStatus,
  SalesPartCancelDecision,
} from '@prisma/client';
import type { DisplayLanguage } from '../../common/i18n/display-language.js';
import { isPlainEmailAddress } from '../../notifications/email/email-address.js';
import { EmailProviderResolver } from '../../notifications/email/email-provider.resolver.js';
import { TypstRenderer } from '../../pdf-typst/typst-renderer.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { deliverPurchaseEmail } from '../purchase-email.delivery.js';
import {
  lockPurchaseOrderHeader,
  lockPurchaseOrderItems,
} from '../purchase-lock.helpers.js';
import { PurchaseOrderDispatchService } from '../purchase-order-dispatch.service.js';
import { PURCHASE_ORDER_SEND_ERROR_CODES as SEND_CODES } from '../purchase-order-send.constants.js';
import type {
  PartCancellationAnswerDto,
  PartCancellationPreviewDto,
  PartCancellationPreviewResponseDto,
  PartCancellationRequestDto,
} from './dto/part-cancellation.dto.js';
import { PartCancellationContext } from './part-cancellation.context.js';
import {
  loadLines,
  lockLine,
  type CancellationLineRow,
  type CancellationScope,
} from './part-cancellation.loader.js';
import {
  buildCancellationDocument,
  buildCancellationText,
  type CancellationMessageData,
} from './part-cancellation.message.js';
import { removeOpenQuantity } from './part-cancellation.quantity.js';
import {
  recordSalesDecision,
  writeCancellation,
} from './part-cancellation.record.js';
import {
  cancellationState,
  openQuantity,
  wasSent,
} from './part-cancellation.rules.js';

const NOT_REQUESTABLE = {
  code: 'PART_CANCELLATION_NOT_REQUESTABLE',
  message: 'Only open lines of one sent order can be cancelled.',
} as const;

/** Lines of one sent order that are still expected and not already asked for. */
function assertRequestable(lines: CancellationLineRow[]): void {
  const orderId = lines[0].purchase_order.id;
  const blocked = lines.some((line) => {
    const state = cancellationState(line);
    return (
      line.purchase_order.id !== orderId ||
      !wasSent(line.purchase_order) ||
      openQuantity(line).eq(0) ||
      line.cancellation?.status === PartCancelStatus.CONFIRMED ||
      state === 'REQUESTED' ||
      state === 'RETURN'
    );
  });
  if (blocked) throw new ConflictException(NOT_REQUESTABLE);
}

/** Step one and two of cancelling a sent line: ask the supplier, then record the answer (AUT-4593). */
@Injectable()
export class PartCancellationRequestService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PartCancellationContext)
    private readonly context: PartCancellationContext,
    @Inject(PurchaseOrderDispatchService)
    private readonly dispatch: PurchaseOrderDispatchService,
    @Inject(TypstRenderer) private readonly typst: TypstRenderer,
    @Inject(EmailProviderResolver)
    private readonly providers: EmailProviderResolver,
  ) {}

  /** The way this brand is ordered and the text for it. */
  async preview(
    dto: PartCancellationPreviewDto,
  ): Promise<PartCancellationPreviewResponseDto> {
    const scope = await this.context.scope();
    const lines = await loadLines(this.prisma, scope, dto.purchaseOrderItemIds);
    assertRequestable(lines);
    const { vendor } = lines[0].purchase_order;
    return {
      suggestedMethod: await this.suggestMethod(scope.tenantId, lines[0]),
      recipientEmail: vendor.email,
      phone: vendor.phone,
      text: buildCancellationText(
        await this.messageData(lines),
        dto.language ?? 'de',
      ).text,
    };
  }

  async request(dto: PartCancellationRequestDto): Promise<void> {
    const scope = await this.context.scope();
    const lines = await loadLines(this.prisma, scope, dto.purchaseOrderItemIds);
    assertRequestable(lines);
    const contactName = dto.contactName?.trim() || null;
    if (dto.method === PartCancelMethod.PHONE && !contactName) {
      throw new BadRequestException({
        code: 'PART_CANCELLATION_CONTACT_REQUIRED',
        message: 'Enter who you called.',
      });
    }
    if (dto.method === PartCancelMethod.EMAIL) {
      await this.sendEmail(scope, lines, dto);
    }
    const userId = await this.context.userId(scope.tenantId);
    await this.prisma.$transaction(async (tx) => {
      await lockPurchaseOrderHeader(
        tx,
        scope.tenantId,
        lines[0].purchase_order.id,
      );
      await lockPurchaseOrderItems(
        tx,
        scope.tenantId,
        dto.purchaseOrderItemIds,
      );
      const current = await loadLines(tx, scope, dto.purchaseOrderItemIds);
      assertRequestable(current);
      for (const line of current) {
        await writeCancellation(tx, scope.tenantId, line, {
          status: PartCancelStatus.REQUESTED,
          received_at_request: line.quantity_received,
          method: dto.method,
          contact_name: contactName,
          requested_at: new Date(),
          requested_by_user_id: userId,
          answered_at: null,
          closed_at: null,
        });
        await recordSalesDecision(
          tx,
          scope.tenantId,
          line,
          SalesPartCancelDecision.CANCEL_ORDER,
        );
      }
    });
  }

  /** Confirmed: the open quantity leaves the order. Refused: it stays and becomes stock. */
  async answer(itemId: string, dto: PartCancellationAnswerDto): Promise<void> {
    const scope = await this.context.scope();
    await this.prisma.$transaction(async (tx) => {
      const line = await lockLine(tx, scope, itemId);
      const state = cancellationState(line);
      if (state !== 'REQUESTED') {
        throw new ConflictException(
          state === 'ARRIVED'
            ? {
                code: 'PART_CANCELLATION_GOODS_ARRIVED',
                message: 'The goods already arrived.',
              }
            : NOT_REQUESTABLE,
        );
      }
      const confirmed = dto.answer === 'CONFIRMED';
      await writeCancellation(tx, scope.tenantId, line, {
        status: confirmed
          ? PartCancelStatus.CONFIRMED
          : PartCancelStatus.REJECTED,
        answered_at: new Date(),
        cost_amount: dto.costAmount ?? null,
        cost_note: dto.costNote?.trim() || null,
        closed_at: confirmed ? new Date() : null,
      });
      if (confirmed) await removeOpenQuantity(tx, scope, line);
    });
  }

  private async suggestMethod(
    tenantId: string,
    line: CancellationLineRow,
  ): Promise<PartCancelMethod> {
    const { vendor_id: vendorId, vendor } = line.purchase_order;
    const brandId = line.catalog_item.brand_id;
    const settings = await this.prisma.vendorOrderSetting.findMany({
      where: {
        tenant_id: tenantId,
        vendor_id: vendorId,
        OR: [{ brand_id: brandId }, { brand_id: null }],
      },
      select: { brand_id: true, method: true },
    });
    const setting =
      settings.find((entry) => entry.brand_id !== null) ?? settings[0];
    const method = setting?.method ?? (vendor.email ? OrderMethod.EMAIL : null);
    if (method === OrderMethod.EMAIL) return PartCancelMethod.EMAIL;
    return method ? PartCancelMethod.TEXT : PartCancelMethod.PHONE;
  }

  private async messageData(
    lines: CancellationLineRow[],
  ): Promise<CancellationMessageData> {
    const order = await this.dispatch.loadDocumentData(
      lines[0].purchase_order.id,
    );
    return {
      orderNumber: order.orderNumber,
      orderedOn: order.createdAt,
      supplierName: order.vendor.name,
      buyer: order.buyer,
      lines: lines.map((line) => ({
        partNo: line.catalog_item.sku,
        name: line.catalog_item.name,
        quantity: openQuantity(line).toString(),
        unit: line.catalog_item.unit,
      })),
    };
  }

  private async sendEmail(
    scope: CancellationScope,
    lines: CancellationLineRow[],
    dto: PartCancellationRequestDto,
  ): Promise<void> {
    const recipient = (
      dto.recipientEmail ??
      lines[0].purchase_order.vendor.email ??
      ''
    ).trim();
    if (!isPlainEmailAddress(recipient)) {
      throw new BadRequestException({
        code: SEND_CODES.PURCHASE_ORDER_RECIPIENT_INVALID,
        message: 'The recipient e-mail address is missing or invalid.',
      });
    }
    const language: DisplayLanguage = dto.language ?? 'de';
    const data = await this.messageData(lines);
    const pdf = await this.typst.render({
      tenantId: scope.tenantId,
      ...buildCancellationDocument(scope.tenantId, data, language),
    });
    const message = buildCancellationText(data, language);
    await deliverPurchaseEmail(this.providers, {
      recipient,
      buyer: data.buyer,
      subject: message.subject,
      text: message.text,
      tag: 'purchase-cancellation',
      idempotencyKey: `purchase-cancellation-${data.orderNumber}-${Date.now()}`,
      attachment: { filename: `${data.orderNumber}-storno.pdf`, content: pdf },
    });
  }
}
