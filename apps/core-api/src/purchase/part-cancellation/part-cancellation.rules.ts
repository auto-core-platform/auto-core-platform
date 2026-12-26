/** AUT-4593: pure rules of the cancellation of an ordered part. */
import {
  OrderMethod,
  PartCancellationChannel,
  PartCancellationStatus,
  Prisma,
  PurchaseOrderStatus,
} from '@prisma/client';
import type { DisplayLanguage } from '../../common/i18n/display-language.js';
import { germanUnitLabel } from '../../common/i18n/inventory-unit-i18n.js';
import type { PartCancellationState } from '../dto/part-cancellation.dto.js';

/** Ordered and not received: the only quantity that can be cancelled. */
export function openQuantity(line: {
  quantity: Prisma.Decimal;
  quantity_received: Prisma.Decimal;
}): Prisma.Decimal {
  return Prisma.Decimal.max(line.quantity.sub(line.quantity_received), 0);
}

/** The supplier knows of this order, so a change needs a message to them. */
export function supplierKnows(order: {
  status: PurchaseOrderStatus;
  sent_at: Date | null;
  order_uploads?: readonly unknown[];
}): boolean {
  return (
    order.status !== PurchaseOrderStatus.DRAFT ||
    order.sent_at !== null ||
    (order.order_uploads?.length ?? 0) > 0
  );
}

/** A reassigned part whose new job no longer needs it is up for a decision again. */
export function effectiveStatus(
  status: PartCancellationStatus | undefined,
  abandoned: boolean,
): PartCancellationStatus {
  if (status === PartCancellationStatus.REASSIGNED && abandoned) {
    return PartCancellationStatus.OPEN;
  }
  return status ?? PartCancellationStatus.OPEN;
}

/** A request without an answer ends on its own once everything has arrived. */
export function cancellationState(
  status: PartCancellationStatus | undefined,
  open: Prisma.Decimal,
): PartCancellationState {
  if (status === PartCancellationStatus.REQUESTED && open.lte(0)) {
    return 'ARRIVED';
  }
  return status ?? 'OPEN';
}

/** What the parts department still has to act on or read. */
export function isOnPartsList(entry: {
  state: PartCancellationState;
  abandoned: boolean;
  acknowledged: boolean;
}): boolean {
  switch (entry.state) {
    case 'OPEN':
      return entry.abandoned;
    case 'REQUESTED':
      return true;
    case 'ARRIVED':
    case 'REFUSED':
    case 'RETURN_AFTER_ARRIVAL':
      return !entry.acknowledged;
    default:
      return false;
  }
}

/** The request goes the way the brand is ordered. */
export function requestChannel(
  method: OrderMethod | undefined,
  vendorEmail: string | null,
): PartCancellationChannel {
  if (method === OrderMethod.PORTAL || method === OrderMethod.FILE) {
    return PartCancellationChannel.PORTAL;
  }
  return vendorEmail
    ? PartCancellationChannel.EMAIL
    : PartCancellationChannel.PHONE;
}

export interface CancellationMessage {
  orderNumber: string;
  vendorName: string;
  buyerName: string;
  sku: string;
  partName: string;
  quantity: string;
  unit: string;
}

export function cancellationText(
  data: CancellationMessage,
  language: DisplayLanguage,
): { subject: string; text: string } {
  const part = `× ${data.sku} ${data.partName}`;
  if (language === 'en') {
    const line = `${data.quantity} ${data.unit} ${part}`;
    return {
      subject: `Cancellation request for purchase order ${data.orderNumber}`,
      text: [
        `Dear ${data.vendorName},`,
        '',
        `please cancel from our purchase order ${data.orderNumber}:`,
        line,
        '',
        'Please confirm the cancellation or tell us that it is no longer possible.',
        '',
        'Kind regards',
        data.buyerName,
      ].join('\n'),
    };
  }
  const line = `${data.quantity.replace('.', ',')} ${germanUnitLabel(data.unit)} ${part}`;
  return {
    subject: `Stornoanfrage zur Bestellung ${data.orderNumber}`,
    text: [
      `Guten Tag ${data.vendorName},`,
      '',
      `bitte stornieren Sie aus unserer Bestellung ${data.orderNumber}:`,
      line,
      '',
      'Bitte bestätigen Sie das Storno oder teilen Sie uns mit, dass es nicht mehr möglich ist.',
      '',
      'Freundliche Grüße',
      data.buyerName,
    ].join('\n'),
  };
}
