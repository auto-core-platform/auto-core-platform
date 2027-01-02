import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsIn,
  IsOptional,
  IsUUID,
  Matches,
} from 'class-validator';
import {
  BAD_DEBT_REASONS,
  type BadDebtReason,
} from '../../finance/receivables/invoice-balance.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const AMOUNT = /^\d{1,8}(\.\d{1,2})?$/;

/** AUT-4237: the fields of the multipart request; the evidence is the file `file`. */
export class RecordBadDebtDto {
  @ApiProperty({
    format: 'uuid',
    description:
      'Id of the write-off; sending it again records nothing further.',
  })
  @IsUUID('4')
  requestId!: string;

  @ApiProperty({ enum: BAD_DEBT_REASONS })
  @IsIn(BAD_DEBT_REASONS)
  reason!: BadDebtReason;

  @ApiProperty({
    format: 'date',
    description:
      'Day the receivable became uncollectable. Its month takes the VAT correction.',
  })
  @IsDateString({ strict: true })
  @Matches(DAY)
  uncollectibleOn!: string;

  @ApiProperty({ example: '1200.00', description: 'Gross, EUR.' })
  @Matches(AMOUNT)
  amount!: string;

  @ApiPropertyOptional({
    example: '10.00',
    description: 'Open dunning fees given up too: a loss without VAT.',
  })
  @IsOptional()
  @Matches(AMOUNT)
  feeAmount?: string;
}

export class ReverseBadDebtDto {
  @ApiPropertyOptional({
    format: 'date',
    description: 'Booking day of the counter entry, today if omitted.',
  })
  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(DAY)
  reversalDate?: string;
}

export class BadDebtPreviewQueryDto {
  @ApiPropertyOptional({
    example: '1200.00',
    description: 'Gross amount to split into loss and VAT correction.',
  })
  @IsOptional()
  @Matches(AMOUNT)
  amount?: string;
}

export class BadDebtPreviewDto {
  @ApiProperty({ description: 'Highest amount that can be written off.' })
  maxAmount!: string;

  @ApiProperty({ enum: ['AT', 'DE'] })
  country!: 'AT' | 'DE';

  @ApiProperty({ format: 'date' })
  invoiceDate!: string;

  @ApiProperty({
    type: String,
    format: 'date',
    nullable: true,
    description:
      'Last closed day. A date up to it needs a corrected VAT return; ACP books the entry today.',
  })
  closedThrough!: string | null;

  @ApiProperty()
  marginScheme!: boolean;

  @ApiProperty({
    description:
      'Highest dunning fee that can be given up too; "0.00" when no sent fee is left.',
  })
  feeMaximum!: string;

  @ApiPropertyOptional({ description: 'Loss without VAT of `amount`.' })
  net?: string;

  @ApiPropertyOptional({ description: 'VAT correction of `amount`.' })
  tax?: string;
}

/** One entry of the bad-debt history of an invoice: a write-off, or money that came in on it later. */
export class BadDebtEntryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({
    enum: [...BAD_DEBT_REASONS, 'RECOVERY'],
  })
  reason!: BadDebtReason | 'RECOVERY';

  @ApiProperty({ description: 'Gross, without sign.' })
  amount!: string;

  @ApiProperty({ description: 'Loss without VAT, without sign.' })
  net!: string;

  @ApiProperty({ description: 'VAT correction, without sign.' })
  tax!: string;

  @ApiProperty({ type: String, nullable: true })
  feeAmount!: string | null;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  uncollectibleOn!: string | null;

  @ApiProperty({ format: 'date' })
  bookedOn!: string;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  reversedOn!: string | null;

  @ApiProperty({ type: String, nullable: true })
  createdByName!: string | null;

  @ApiProperty({ type: String, nullable: true })
  evidenceFileName!: string | null;
}
