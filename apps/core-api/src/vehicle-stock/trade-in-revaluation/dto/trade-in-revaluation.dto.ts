import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { MaxVehiclePrice } from '../../dto/vehicle-price-limit.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class SaveTradeInArrivalDto {
  @ApiProperty({ description: 'Mileage of the car as it arrived.' })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(9_999_999)
  mileage!: number;

  @ApiPropertyOptional({ description: 'Condition of the car as it arrived.' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  condition?: string;
}

export class ProposeTradeInValueDto {
  @ApiProperty({
    description: 'New trade-in value (EUR), below the current one.',
  })
  @Type(() => Number)
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 2 })
  @Min(0.01)
  @MaxVehiclePrice()
  new_value!: number;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class TakeOutTradeInDto {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class TradeInLoanSplitDto {
  @ApiProperty({ type: String, nullable: true })
  bank!: string | null;

  @ApiProperty()
  loan_amount!: string;

  @ApiProperty({ description: 'Paid to the bank out of the trade-in value.' })
  to_bank!: string;

  @ApiProperty({
    description:
      'Value less the loan; negative when the value no longer covers it.',
  })
  remainder!: string;
}

export class TradeInFactsDto {
  @ApiProperty()
  purchase_id!: string;

  @ApiProperty({ description: 'The car is already booked into stock.' })
  received!: boolean;

  @ApiProperty()
  vehicle_label!: string;

  @ApiProperty()
  value!: string;

  @ApiProperty({ type: Number, nullable: true })
  agreed_mileage!: number | null;

  @ApiProperty({ type: String, nullable: true })
  agreed_condition!: string | null;

  @ApiProperty({ type: String, nullable: true, format: 'date' })
  valid_until!: string | null;

  @ApiProperty({ type: Number, nullable: true })
  arrival_mileage!: number | null;

  @ApiProperty({ type: String, nullable: true })
  arrival_condition!: string | null;

  @ApiProperty({ type: Number, nullable: true })
  mileage_difference!: number | null;

  @ApiProperty({ type: TradeInLoanSplitDto, nullable: true })
  loan_split!: TradeInLoanSplitDto | null;
}

export class TradeInRevaluationDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: ['NEW_VALUE', 'TAKEN_OUT'] })
  kind!: 'NEW_VALUE' | 'TAKEN_OUT';

  @ApiProperty({ enum: ['PROPOSED', 'APPLIED'] })
  status!: 'PROPOSED' | 'APPLIED';

  @ApiProperty()
  old_value!: string;

  @ApiProperty()
  new_value!: string;

  @ApiProperty()
  difference!: string;

  @ApiProperty()
  reason!: string;

  @ApiProperty()
  photo_count!: number;

  @ApiProperty()
  signed!: boolean;

  @ApiProperty({
    description:
      'Booked against the issued invoice; only then is there a statement.',
  })
  invoiced!: boolean;

  @ApiProperty()
  created_at!: string;

  @ApiProperty({ type: String, nullable: true })
  applied_at!: string | null;

  @ApiProperty({ type: TradeInLoanSplitDto, nullable: true })
  loan_split!: TradeInLoanSplitDto | null;
}

export class TradeInValueStateDto {
  @ApiProperty({ enum: ['DRAFT', 'INVOICED', 'CANCELLED', 'REVERSED'] })
  sale_status!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    enum: [
      'VEHICLE_TRADE_IN_CAR_SOLD',
      'VEHICLE_TRADE_IN_VALUE_NOT_CHANGEABLE',
      'VEHICLE_TRADE_IN_VALUE_IN_MARGIN_VAT',
    ],
  })
  blocked_code!: string | null;

  @ApiProperty({ type: String, nullable: true })
  invoice_number!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Still open on the invoice; null for a draft or while the loan amount is missing.',
  })
  open_amount!: string | null;

  @ApiProperty({
    description: 'The recorded loan of the trade-in car has no amount yet.',
  })
  loan_amount_missing!: boolean;

  @ApiProperty({ type: TradeInFactsDto, nullable: true })
  trade_in!: TradeInFactsDto | null;

  @ApiProperty({ type: TradeInRevaluationDto, isArray: true })
  revaluations!: TradeInRevaluationDto[];
}
