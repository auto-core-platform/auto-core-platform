import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { WorkshopCancelReason } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';

export class CancelWorkshopOrderReturnLocationDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  reservationId!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  locationId!: string;
}

export class CancelWorkshopOrderDto {
  @ApiProperty({
    enum: WorkshopCancelReason,
    description: 'Why the order is cancelled (AUT-4028).',
  })
  @IsEnum(WorkshopCancelReason)
  reason!: WorkshopCancelReason;

  @ApiPropertyOptional({
    maxLength: 500,
    description: 'Free text added to the reason; stays internal.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Fallback return bin ID for staged parts when no per-reservation override is given.',
  })
  @IsOptional()
  @IsUUID()
  returnLocationId?: string;

  @ApiPropertyOptional({
    type: [CancelWorkshopOrderReturnLocationDto],
    description: 'Per-reservation return bin overrides for staged parts.',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CancelWorkshopOrderReturnLocationDto)
  returnLocations?: CancelWorkshopOrderReturnLocationDto[];

  @ApiPropertyOptional({
    description:
      'Email the cancellation to the customer (AUT-3784, AUT-4148). Refused with 422 when that mail cannot be written.',
  })
  @IsOptional()
  @IsBoolean()
  notifyCustomer?: boolean;

  @ApiPropertyOptional({
    maxLength: 500,
    description: 'Staff message added to the cancellation email.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  customerMessage?: string;
}

export class CancelWorkshopOrderPreviewLocationDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  code!: string;

  @ApiProperty()
  name!: string;
}

export class CancelWorkshopOrderPreviewItemDto {
  @ApiProperty()
  reservationId!: string;

  @ApiProperty()
  lineItemId!: string;

  @ApiProperty({ nullable: true, type: String })
  itemNo!: string | null;

  @ApiProperty()
  description!: string;

  @ApiProperty()
  quantity!: number;

  @ApiProperty({ nullable: true, type: String })
  unit!: string | null;

  @ApiProperty({
    nullable: true,
    type: () => CancelWorkshopOrderPreviewLocationDto,
  })
  originLocation!: CancelWorkshopOrderPreviewLocationDto | null;

  @ApiProperty({
    nullable: true,
    type: () => CancelWorkshopOrderPreviewLocationDto,
  })
  defaultLocation!: CancelWorkshopOrderPreviewLocationDto | null;

  @ApiProperty({
    nullable: true,
    type: () => CancelWorkshopOrderPreviewLocationDto,
  })
  resolvedLocation!: CancelWorkshopOrderPreviewLocationDto | null;

  @ApiProperty({ enum: ['origin', 'default', 'none'] })
  resolutionSource!: 'origin' | 'default' | 'none';
}

export class CancelWorkshopOrderCustomerNoticeDto {
  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'Address the cancellation can be mailed to; null when the customer has to be called.',
  })
  email!: string | null;
}

export class CancelWorkshopOrderPreviewAppointmentDto {
  @ApiProperty()
  startAt!: string;

  @ApiProperty({ nullable: true, type: String })
  bayName!: string | null;
}

export class CancelWorkshopOrderPreviewEstimateDto {
  @ApiProperty()
  versionNumber!: number;

  @ApiProperty({ enum: ['SENT', 'APPROVED'] })
  status!: 'SENT' | 'APPROVED';
}

export class CancelWorkshopOrderPreviewReservedPartDto {
  @ApiProperty()
  lineItemId!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty()
  quantity!: number;

  @ApiProperty({ nullable: true, type: String })
  unit!: string | null;
}

export class CancelWorkshopOrderPreviewResponseDto {
  @ApiProperty({
    nullable: true,
    type: () => CancelWorkshopOrderPreviewAppointmentDto,
  })
  appointment!: CancelWorkshopOrderPreviewAppointmentDto | null;

  @ApiProperty({ type: [CancelWorkshopOrderPreviewEstimateDto] })
  estimates!: CancelWorkshopOrderPreviewEstimateDto[];

  @ApiProperty({ type: [CancelWorkshopOrderPreviewReservedPartDto] })
  reservedParts!: CancelWorkshopOrderPreviewReservedPartDto[];

  @ApiProperty({ type: [CancelWorkshopOrderPreviewItemDto] })
  stagedParts!: CancelWorkshopOrderPreviewItemDto[];

  @ApiProperty({
    nullable: true,
    type: () => CancelWorkshopOrderCustomerNoticeDto,
    description:
      'Set for a future appointment somebody waits for: a confirmed online booking, or a scheduled order with a customer.',
  })
  customerNotice!: CancelWorkshopOrderCustomerNoticeDto | null;

  @ApiProperty({
    description: 'Clocked minutes on the order, running times included.',
  })
  trackedMinutes!: number;

  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Rate of a labor line on the order, offered for "bill time".',
  })
  suggestedHourlyRate!: number | null;
}
