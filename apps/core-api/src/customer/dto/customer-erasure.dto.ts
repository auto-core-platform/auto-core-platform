import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional } from 'class-validator';
import { IsCalendarDate } from '../../common/validation/calendar-date.js';
import type { ErasureBlockerCategory } from '../../custom-fields/customer-erasure-blockers.js';
import type { CustomerErasureWorkflowState } from '../../custom-fields/custom-fields-gdpr.service.js';

export class ErasureBlockerPageDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  number!: string;

  @ApiProperty()
  href!: string;

  @ApiProperty()
  siteId!: string;

  @ApiProperty()
  siteName!: string;
}

export class ErasureBlockerItemDto {
  @ApiProperty({
    enum: [
      'OPEN_INVOICE',
      'OPEN_LEGACY_ITEM',
      'OPEN_CREDIT',
      'OPEN_WORKSHOP_ORDER',
      'OPEN_SALES_ORDER',
      'OPEN_WARRANTY_CLAIM',
      'OPEN_VEHICLE_ORDER',
      'STORED_TYRE_SET',
      'LOANER_OUT',
      'OPEN_LOANER_FEE',
    ],
  })
  category!: ErasureBlockerCategory;

  @ApiProperty()
  id!: string;

  @ApiProperty()
  reference!: string;

  @ApiProperty({ type: String, nullable: true })
  amount!: string | null;

  @ApiProperty({ type: String, nullable: true })
  currency!: string | null;

  /** Set on an item from the previous system. */
  @ApiPropertyOptional({ type: Boolean })
  legacy?: boolean;

  /** Set on completed work whose invoices are all credited in full. */
  @ApiPropertyOptional({ type: Boolean })
  credited?: boolean;

  /** Only for `STORED_TYRE_SET`. */
  @ApiPropertyOptional({ type: ErasureBlockerPageDto })
  tyreSet?: ErasureBlockerPageDto;

  /** Only for `OPEN_LOANER_FEE`. */
  @ApiPropertyOptional({ type: ErasureBlockerPageDto })
  loanerFee?: ErasureBlockerPageDto;
}

export class ErasureBlockerSummaryDto {
  @ApiProperty()
  blocked!: boolean;

  @ApiProperty()
  totalCount!: number;

  /** Owed by the customer, in `currency`; items in another currency are only listed. */
  @ApiProperty()
  totalAmount!: string;

  /** Owed to the customer, in `currency`. */
  @ApiProperty()
  totalCredit!: string;

  @ApiProperty()
  currency!: string;

  @ApiProperty({ type: [ErasureBlockerItemDto] })
  items!: ErasureBlockerItemDto[];

  @ApiProperty({ type: 'object', additionalProperties: { type: 'number' } })
  countsByCategory!: Partial<Record<ErasureBlockerCategory, number>>;
}

export class CustomerErasureTaskDto {
  @ApiProperty({
    enum: ['REPLY_TO_CUSTOMER', 'ERASURE_READY_FOR_CONFIRMATION'],
  })
  kind!: 'REPLY_TO_CUSTOMER' | 'ERASURE_READY_FOR_CONFIRMATION';

  @ApiProperty({ type: String, nullable: true })
  dueAt!: string | null;

  @ApiProperty({ type: String, nullable: true })
  completedAt!: string | null;
}

export class CustomerErasureStatusDto {
  @ApiProperty()
  customerId!: string;

  @ApiProperty({
    enum: [
      'ELIGIBLE',
      'BLOCKED',
      'PENDING_BLOCKED',
      'PENDING_REPLY',
      'READY_FOR_ERASURE',
      'ERASED',
    ],
  })
  state!: CustomerErasureWorkflowState;

  @ApiProperty()
  erased!: boolean;

  @ApiProperty({
    description: 'AUT-4698: erased before, but the record holds data again.',
  })
  dataReturned!: boolean;

  @ApiProperty({ type: String, nullable: true })
  erasureRequestedAt!: string | null;

  @ApiProperty({ type: String, nullable: true })
  erasureResponseDueAt!: string | null;

  @ApiProperty({ type: String, nullable: true })
  erasureResponseCompletedAt!: string | null;

  @ApiProperty({ type: ErasureBlockerSummaryDto })
  blockers!: ErasureBlockerSummaryDto;

  @ApiProperty({ type: [CustomerErasureTaskDto] })
  tasks!: CustomerErasureTaskDto[];
}

export class CustomerErasureRequestDto {
  /** Day the request was received (`YYYY-MM-DD`); today when left out. */
  @ApiPropertyOptional({ type: String, format: 'date' })
  @IsOptional()
  @IsCalendarDate('DATE_INVALID')
  receivedOn?: string;
}
