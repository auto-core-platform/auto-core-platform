import { ApiProperty } from '@nestjs/swagger';

export const PURCHASE_ORDER_HISTORY_EVENT_TYPES = [
  'ORDER_CREATED',
  'ORDER_SENT',
  'ORDER_RESENT',
  'CHANGE_SENT',
  'CANCELLATION_SENT',
  'SUPPLIER_INFORMED_BY_PHONE',
  'ORDER_CANCELLED',
  'ITEM_ADDED',
  'ITEM_REMOVED',
  'QUANTITY_CHANGED',
  'PRICE_CHANGED',
  'DELIVERY_PRICE_CHANGED',
  'GOODS_RECEIVED',
  'GOODS_RECEIPT_REVERSED',
  'RECEIPT_DELIVERY_NOTE_CORRECTED',
  'RECEIPT_DATE_CORRECTED',
  'RECEIPT_NOTE_CORRECTED',
] as const;

export type PurchaseOrderHistoryEventType =
  (typeof PURCHASE_ORDER_HISTORY_EVENT_TYPES)[number];

export class PurchaseOrderHistoryActorDto {
  @ApiProperty({ type: String, nullable: true })
  userId!: string | null;

  @ApiProperty({ type: String, nullable: true })
  name!: string | null;

  @ApiProperty({
    description: 'True when a job or script wrote the change, not a user.',
  })
  isSystem!: boolean;
}

export class PurchaseOrderHistoryEventDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({
    enum: PURCHASE_ORDER_HISTORY_EVENT_TYPES,
    enumName: 'PurchaseOrderHistoryEventType',
  })
  type!: PurchaseOrderHistoryEventType;

  @ApiProperty({ format: 'date-time' })
  occurredAt!: string;

  @ApiProperty({ type: () => PurchaseOrderHistoryActorDto, nullable: true })
  actor!: PurchaseOrderHistoryActorDto | null;

  @ApiProperty({ type: String, nullable: true })
  itemId!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'SKU and name of the line, when the line is known.',
  })
  itemLabel!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Old quantity, unit cost or receipt field. Null when the event has no previous value.',
  })
  from!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'New quantity, unit cost or receipt field, or the quantity received (negative when reversed).',
  })
  to!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Reason given when the order was cancelled or a goods receipt reversed.',
  })
  reason!: string | null;

  @ApiProperty({
    description:
      'True when a line was added, removed or changed after the order was sent.',
  })
  afterSent!: boolean;
}

export class PurchaseOrderHistoryResponseDto {
  @ApiProperty({ type: [PurchaseOrderHistoryEventDto] })
  data!: PurchaseOrderHistoryEventDto[];

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Cursor of the next (older) page. Null when nothing is left.',
  })
  nextCursor!: string | null;
}
