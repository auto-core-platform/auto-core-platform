import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNumber,
  Max,
  Min,
  IsBoolean,
  IsOptional,
  IsISO8601,
} from 'class-validator';
import {
  MASTER_DATA_TEXT_ERROR_CODES,
  TrimmedNonEmptyString,
} from '../../common/decorators/trimmed-non-empty-string.decorator.js';

const MAX_CASH_LIMIT = 100_000;

export class CreateCashRegisterDto {
  @ApiProperty({ maxLength: 60, example: 'Werkstatt' })
  @TrimmedNonEmptyString(60, MASTER_DATA_TEXT_ERROR_CODES)
  name!: string;
}

export class AnnualReceiptDto {
  @ApiProperty({ example: 2026 })
  year!: number;

  @ApiProperty({
    enum: ['MISSING', 'PENDING', 'FAILED', 'OK'],
    description: 'The receipt and its FinanzOnline check.',
  })
  check!: 'MISSING' | 'PENDING' | 'FAILED' | 'OK';

  @ApiProperty({
    description: 'From 15 January until the check is positive.',
  })
  overdue!: boolean;
}

const RECEIPT_FAILURES = [
  'PROVIDER',
  'REJECTED',
  'OUTAGE',
  'WAITING',
  'NO_CLOSE',
  'MISMATCH',
] as const;

export class RegisterDutiesDto {
  @ApiProperty({ type: AnnualReceiptDto, nullable: true })
  annualReceipt!: AnnualReceiptDto | null;

  @ApiProperty({
    type: [String],
    example: ['2026-03'],
    description: 'Past months without a monthly receipt.',
  })
  missingMonths!: string[];

  @ApiProperty({ enum: RECEIPT_FAILURES, nullable: true })
  receiptFailure!: (typeof RECEIPT_FAILURES)[number] | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  receiptFailedAt!: string | null;

  @ApiProperty({ enum: RECEIPT_FAILURES, nullable: true })
  exportFailure!: (typeof RECEIPT_FAILURES)[number] | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  exportFailedAt!: string | null;
}

export class RegisterTseDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Serial number of the TSE, null until it is initialized.',
  })
  serialNumber!: string | null;

  @ApiProperty({
    description:
      'The register is out of use, but the TSE still has to be ended or its export stored.',
  })
  endPending!: boolean;
}

export class RegisterOutageDto {
  @ApiProperty({ type: String, format: 'date-time' })
  startedAt!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  endedAt!: string | null;

  @ApiProperty({
    description:
      'Open for 24 hours and not reported yet: it must be reported before 48 hours are over.',
  })
  reportDue!: boolean;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  reportedAt!: string | null;

  @ApiProperty({ type: Boolean, nullable: true })
  reportedManually!: boolean | null;
}

export class RegisterOutageReportDto {
  @ApiPropertyOptional({
    description:
      'When it was reported by hand in FinanzOnline. Without it ACP reports through the provider.',
  })
  @IsOptional()
  @IsISO8601()
  reportedAt?: string;
}

export class RegisterOutageReportResultDto {
  @ApiProperty({
    description: 'False: the provider did not answer, report by hand.',
  })
  reported!: boolean;
}

export class CashRegisterDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ enum: ['AT', 'DE'] })
  country!: 'AT' | 'DE';

  @ApiProperty({ type: String, nullable: true })
  serialNumber!: string | null;

  @ApiProperty({ enum: ['TEST', 'LIVE'] })
  env!: 'TEST' | 'LIVE';

  @ApiProperty({
    enum: ['PENDING_SETUP', 'ACTIVE', 'OUTAGE', 'DECOMMISSIONED'],
  })
  state!: 'PENDING_SETUP' | 'ACTIVE' | 'OUTAGE' | 'DECOMMISSIONED';

  @ApiPropertyOptional({
    type: RegisterOutageDto,
    description: 'Austria: the outage of the signing provider still to handle.',
  })
  outage?: RegisterOutageDto;

  @ApiProperty({
    enum: ['PENDING', 'OK', 'FAILED'],
    nullable: true,
    description:
      'Austria: FinanzOnline check of the start receipt; null before it exists.',
  })
  startCheck!: 'PENDING' | 'OK' | 'FAILED' | null;

  @ApiPropertyOptional({
    type: RegisterDutiesDto,
    description: 'Austria: period receipts and archive of a register in use.',
  })
  duties?: RegisterDutiesDto;

  @ApiPropertyOptional({
    type: RegisterTseDto,
    description: 'Germany: present once the setup at the TSE has started.',
  })
  tse?: RegisterTseDto;
}

/** Limits of the company (AUT-4575), in EUR; above them a second person confirms. */
export class CashLimitsDto {
  @ApiProperty({ example: 100 })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(MAX_CASH_LIMIT)
  smallExpense!: number;

  @ApiProperty({ example: 10 })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(MAX_CASH_LIMIT)
  countDifference!: number;

  @ApiPropertyOptional({
    description:
      'AUT-4490: the legal form has a private owner; private movements are allowed.',
  })
  @IsOptional()
  @IsBoolean()
  privateOwner?: boolean;
}

export class SiteCashRegistersDto {
  @ApiProperty({
    enum: ['COUNTRY', 'MODE'],
    nullable: true,
    description:
      'Why no register can be created: no register for this country, or another fiscal mode.',
  })
  blocker!: 'COUNTRY' | 'MODE' | null;

  @ApiProperty({ enum: ['AT', 'DE'] })
  country!: 'AT' | 'DE';

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description:
      'Austria: when the provider last accepted the FinanzOnline register user.',
  })
  finanzOnlineVerifiedAt!: string | null;

  @ApiProperty({ type: [CashRegisterDto] })
  registers!: CashRegisterDto[];

  @ApiProperty({ type: CashLimitsDto })
  limits!: CashLimitsDto;
}
