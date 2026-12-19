import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { IsCalendarDate } from '../../common/validation/calendar-date.js';

export const TYRE_OUTBOUND_STATES = [
  'NONE',
  'ASSIGNED',
  'CONFLICT',
  'SET_UNAVAILABLE',
  'FULFILLED',
] as const;

export class TyreOutboundAssignDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  tyreSetId!: string;
}

export class TyreOutboundListQueryDto {
  @ApiPropertyOptional({
    example: '2026-12-07',
    description: 'Appointment day (site time zone). Defaults to today.',
  })
  @IsOptional()
  @IsCalendarDate('DATE_INVALID')
  date?: string;
}

export class TyreOutboundSetDto {
  @ApiProperty()
  tyreSetId!: string;

  @ApiProperty()
  number!: string;

  @ApiProperty()
  label!: string;

  @ApiProperty({ example: 'IN_STORAGE' })
  status!: string;

  @ApiPropertyOptional({ nullable: true, type: String })
  locationCode!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  binLabel!: string | null;
}

export class TyreOutboundCompetingOrderDto {
  @ApiProperty()
  workshopOrderId!: string;

  @ApiProperty()
  orderNumber!: string;
}

export class TyreOutboundAssignmentStateDto {
  @ApiProperty()
  workshopOrderId!: string;

  @ApiProperty({ enum: TYRE_OUTBOUND_STATES })
  state!: (typeof TYRE_OUTBOUND_STATES)[number];

  @ApiProperty({
    description: 'True only for an unambiguous assignment on a booked order.',
  })
  pickable!: boolean;

  @ApiPropertyOptional({ nullable: true, type: TyreOutboundSetDto })
  set!: TyreOutboundSetDto | null;

  @ApiProperty({ type: [TyreOutboundCompetingOrderDto] })
  competingOrders!: TyreOutboundCompetingOrderDto[];
}

export class TyreOutboundPickableItemDto {
  @ApiProperty()
  assignmentId!: string;

  @ApiProperty()
  workshopOrderId!: string;

  @ApiProperty()
  orderNumber!: string;

  @ApiProperty()
  scheduledStartAt!: string;

  @ApiPropertyOptional({ nullable: true, type: String })
  plate!: string | null;

  @ApiProperty({ type: TyreOutboundSetDto })
  set!: TyreOutboundSetDto;
}

export class TyreOutboundPickableListDto {
  @ApiProperty({ example: '2026-12-07' })
  date!: string;

  @ApiProperty({ type: [TyreOutboundPickableItemDto] })
  items!: TyreOutboundPickableItemDto[];
}
