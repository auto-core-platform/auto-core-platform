import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Transform } from 'class-transformer';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export const VEHICLE_LOAN_STATES = [
  'LETTER_REQUESTED',
  'AMOUNT_KNOWN',
  'PAID',
  'PAPERS_RECEIVED',
] as const;
export type VehicleLoanState = (typeof VEHICLE_LOAN_STATES)[number];

export class SaveVehicleLoanDto {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  bank!: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  contract_number!: string;

  @ApiPropertyOptional({ description: 'Missing while the letter is requested' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(99999999.99)
  amount?: number;

  @ApiPropertyOptional({ description: 'Calendar day YYYY-MM-DD' })
  @IsOptional()
  @Matches(DAY)
  valid_until?: string;
}

export class ReceiveVehiclePapersDto {
  @ApiProperty({ description: 'Calendar day YYYY-MM-DD' })
  @Matches(DAY)
  receivedOn!: string;
}

export class VehicleLoanAmountDto {
  @ApiProperty({ description: 'Decimal string' }) amount!: string;
  @ApiProperty({ type: String, format: 'date', nullable: true })
  valid_until!: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) recorded_at!: string;
}

export class VehicleLoanRecordDto {
  @ApiProperty() bank!: string;
  @ApiProperty() contract_number!: string;
  @ApiProperty({ type: String, nullable: true, description: 'Decimal string' })
  amount!: string | null;
  @ApiProperty({ type: String, format: 'date', nullable: true })
  valid_until!: string | null;
  @ApiProperty({ type: String, nullable: true }) letter_filename!:
    string | null;
  @ApiProperty({ type: String, format: 'date', nullable: true })
  papers_received_on!: string | null;
  @ApiProperty({ type: [VehicleLoanAmountDto] })
  amounts!: VehicleLoanAmountDto[];
}

export class VehicleLoanSplitDto {
  @ApiProperty({ type: String, nullable: true, description: 'Decimal string' })
  bank_amount!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Decimal string: the seller part; null where it would show a purchase price the caller may not see',
  })
  customer_share!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Decimal string: owed by the seller; null like the seller part',
  })
  customer_owes!: string | null;
}

export class VehicleLoanDeclaredDto {
  @ApiProperty({ type: String, nullable: true }) bank!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Decimal string' })
  amount!: string | null;
}

export class VehicleLoanViewDto {
  @ApiProperty({ type: VehicleLoanRecordDto, nullable: true })
  record!: VehicleLoanRecordDto | null;
  @ApiProperty({
    type: VehicleLoanDeclaredDto,
    nullable: true,
    description: 'What the seller declared in the contract',
  })
  declared!: VehicleLoanDeclaredDto | null;
  @ApiProperty({ type: VehicleLoanSplitDto, nullable: true })
  split!: VehicleLoanSplitDto | null;
  @ApiProperty({ enum: VEHICLE_LOAN_STATES, nullable: true, type: String })
  state!: VehicleLoanState | null;
  @ApiProperty({ type: String, format: 'date', nullable: true })
  bank_paid_on!: string | null;
  @ApiProperty() cancelled!: boolean;
}
