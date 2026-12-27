import { ApiProperty, ApiPropertyOptional, PickType } from '@nestjs/swagger';
import { WorkshopAbortCharge } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { CancelWorkshopOrderDto } from './cancel-workshop-order.dto.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class AbortWorkshopOrderDto extends PickType(CancelWorkshopOrderDto, [
  'returnLocationId',
  'returnLocations',
] as const) {
  @ApiProperty({ maxLength: 500 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;

  @ApiProperty({
    enum: WorkshopAbortCharge,
    description:
      'NOTHING cancels the order; TIME completes it with the clocked time.',
  })
  @IsEnum(WorkshopAbortCharge)
  charge!: WorkshopAbortCharge;

  @ApiPropertyOptional({ description: 'Net hourly rate; required for TIME.' })
  @ValidateIf((dto: AbortWorkshopOrderDto) => dto.charge === 'TIME')
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(10000)
  hourlyRate?: number;

  @ApiPropertyOptional({
    maxLength: 100,
    description:
      'Text of the invoice line, followed by the task title; required for TIME.',
  })
  @ValidateIf((dto: AbortWorkshopOrderDto) => dto.charge === 'TIME')
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  timeLineLabel?: string;
}
