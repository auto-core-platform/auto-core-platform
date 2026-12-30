import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { TyreSeason } from '@prisma/client';
import {
  IsDateString,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
} from 'class-validator';

export const TYRE_PREPARE_STATES = ['OK', 'TYRE_PREPARE_TOO_MANY'] as const;
export type TyrePrepareState = (typeof TYRE_PREPARE_STATES)[number];

export const TYRE_PREPARE_SET_SOURCES = [
  'ASSIGNED',
  'ORDER_LINK',
  'SEASON',
  'ALL_STORED',
] as const;
export type TyrePrepareSetSource = (typeof TYRE_PREPARE_SET_SOURCES)[number];

export class TyrePrepareQueryDto {
  @ApiPropertyOptional({
    example: '2026-12-07',
    description:
      'Target day (site time zone). Defaults to the lead time in working days.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date?: string;
}

export class TyrePrepareOtherOwnerDto {
  @ApiProperty({
    description: "The set's customer no longer holds the vehicle.",
  })
  previousOwner!: boolean;

  @ApiPropertyOptional({
    type: String,
    description: 'Omitted without customer.read.',
  })
  name?: string;
}

export class TyrePrepareItemDto {
  @ApiProperty()
  workshopOrderId!: string;

  @ApiProperty()
  orderNumber!: string;

  @ApiProperty()
  scheduledStartAt!: string;

  @ApiPropertyOptional({ nullable: true, type: String })
  bayName!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  plate!: string | null;

  @ApiPropertyOptional({
    type: String,
    description: 'Omitted without customer.read.',
  })
  customerName?: string;

  @ApiPropertyOptional({
    type: TyrePrepareOtherOwnerDto,
    description: 'Set when the set belongs to another customer than the order.',
  })
  otherOwner?: TyrePrepareOtherOwnerDto;

  @ApiProperty()
  tyreSetId!: string;

  @ApiProperty()
  setLabel!: string;

  @ApiProperty({ example: 'TS-000036' })
  setNumber!: string;

  @ApiProperty({
    type: [String],
    description:
      'Tyre sizes of the set; two for mixed fitment (front first), empty when unknown.',
  })
  sizes!: string[];

  @ApiProperty({ enum: TyreSeason, enumName: 'TyreSeason' })
  season!: TyreSeason;

  @ApiPropertyOptional({ nullable: true, type: String })
  locationCode!: string | null;

  @ApiPropertyOptional({ nullable: true, type: String })
  binLabel!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    enum: ['GOOD', 'RECOMMENDED', 'URGENT'],
    description: 'Worst wheel status of the latest measurement (urgency).',
  })
  worstStatus!: 'GOOD' | 'RECOMMENDED' | 'URGENT' | null;

  @ApiProperty()
  dotWarning!: boolean;

  @ApiProperty({ enum: TYRE_PREPARE_SET_SOURCES })
  setSource!: TyrePrepareSetSource;

  @ApiProperty({
    description:
      'Several sets fit and none is assigned (or the assigned one left storage): the set is to be clarified.',
  })
  needsSetChoice!: boolean;

  @ApiProperty({
    description: 'The order accepts an outgoing set assignment (customer job).',
  })
  setAssignable!: boolean;

  @ApiProperty()
  prepared!: boolean;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'Send back as expectedPreparedAt when unticking.',
  })
  preparedAt!: string | null;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Reported issue and planned tasks of the appointment.',
  })
  occasion!: string | null;

  @ApiProperty({
    description:
      'Wheels are in storage, but neither a tyre change nor an assigned or linked set calls for them.',
  })
  maybe!: boolean;
}

export const TYRE_SHELF_RETURN_REASONS = [
  'CANCELLED',
  'MOVED',
  'FINISHED',
] as const;

/** AUT-4198: prepared wheels that no order needs any more. */
export class TyreShelfReturnDto {
  @ApiProperty()
  tyreSetId!: string;

  @ApiProperty()
  workshopOrderId!: string;

  @ApiProperty()
  orderNumber!: string;

  @ApiProperty({ nullable: true, type: String })
  plate!: string | null;

  @ApiProperty()
  setLabel!: string;

  @ApiProperty({ nullable: true, type: String })
  locationCode!: string | null;

  @ApiProperty({ nullable: true, type: String })
  binLabel!: string | null;

  @ApiProperty({ description: 'Send back as expectedPreparedAt when done.' })
  preparedAt!: string;

  @ApiProperty({ enum: TYRE_SHELF_RETURN_REASONS })
  reason!: (typeof TYRE_SHELF_RETURN_REASONS)[number];
}

export class TyrePrepareListResponseDto {
  @ApiProperty({ example: '2026-12-07' })
  targetDate!: string;

  @ApiProperty()
  leadWorkingDays!: number;

  @ApiProperty({ enum: TYRE_PREPARE_STATES })
  state!: TyrePrepareState;

  @ApiProperty({ type: [TyrePrepareItemDto] })
  items!: TyrePrepareItemDto[];

  @ApiProperty({
    type: [TyreShelfReturnDto],
    description: 'Prepared wheels to put back, independent of the target day.',
  })
  returns!: TyreShelfReturnDto[];
}

export class TyrePrepareTickDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  workshopOrderId!: string;
}

export class TyrePrepareUntickQueryDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  workshopOrderId!: string;

  @ApiProperty({ description: 'preparedAt as returned by the list.' })
  @IsDateString()
  expectedPreparedAt!: string;

  @ApiPropertyOptional({
    enum: ['true'],
    description: 'The wheels are back on the shelf; recorded on the set.',
  })
  @IsOptional()
  @IsIn(['true'])
  returned?: 'true';
}

export class TyrePreparationResponseDto {
  @ApiProperty()
  tyreSetId!: string;

  @ApiProperty()
  workshopOrderId!: string;

  @ApiProperty()
  prepared!: boolean;

  @ApiPropertyOptional({ nullable: true, type: String })
  preparedAt!: string | null;
}
