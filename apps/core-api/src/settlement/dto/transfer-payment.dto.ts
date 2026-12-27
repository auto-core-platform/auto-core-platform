import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PayoutWay } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** AUT-2640: manual bank transfer without a camt statement. */
export class RecordTransferPaymentDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  idempotencyKey!: string;

  @ApiProperty({ format: 'date', example: '2026-12-14' })
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  bookingDate!: string;

  @ApiProperty({ example: '60.00', description: 'EUR, up to the open amount.' })
  @Matches(/^\d{1,8}(\.\d{1,2})?$/)
  amount!: string;

  @ApiProperty({
    maxLength: 140,
    description: 'Short reference. No personal data.',
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(140)
  reference!: string;

  @ApiPropertyOptional({
    description:
      'Paid by the bank of a loan-financed vehicle sale: settles the bank part, not the customer part.',
  })
  @IsOptional()
  @IsBoolean()
  fromFinancer?: boolean;
}

/** AUT-3327: only the manual transfer asks back about its booking date. */
export class ConfirmableTransferPaymentDto extends RecordTransferPaymentDto {
  @ApiPropertyOptional({
    description: 'Book although the date raised PAYMENT_CONFIRMATION_REQUIRED.',
  })
  @IsOptional()
  @IsBoolean()
  confirmWarnings?: boolean;
}

export class ReverseTransferPaymentDto {
  @ApiProperty({ maxLength: 500, description: 'Trimmed, not empty.' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

/** AUT-4612: a manual transfer is reversed on its own booking day. */
export class ReverseRecordedTransferDto extends ReverseTransferPaymentDto {
  @ApiPropertyOptional({
    format: 'date',
    example: '2026-12-14',
    description:
      'Booking day of the reversal, today if omitted. Not before the transfer, not in the future, not in a locked period.',
  })
  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  reversalDate?: string;
}

/** AUT-2945: payout of customer credit (the amount defaults client-side to the credit of the invoice). */
export class RecordCreditPayoutDto extends RecordTransferPaymentDto {
  @ApiProperty({
    enum: PayoutWay,
    enumName: 'PayoutWay',
    description: 'AUT-4490: how the money was paid back.',
  })
  @IsEnum(PayoutWay)
  payoutWay!: PayoutWay;

  @ApiPropertyOptional({
    description:
      'CASH or CARD at an ACP register: the register that pays it out.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  registerId?: string;

  @ApiPropertyOptional({
    maxLength: 60,
    description: 'CASH or CARD without an ACP register: receipt number.',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(60)
  receiptNumber?: string;

  @ApiPropertyOptional({ format: 'date' })
  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  receiptDate?: string;

  @ApiPropertyOptional({
    maxLength: 200,
    description: 'Needed when paid back another way than the customer paid.',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  reason?: string;
}

/** AUT-2945: offset of the credit of this invoice against an open invoice of the same customer. */
export class RecordCreditOffsetDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  idempotencyKey!: string;

  @ApiProperty({ format: 'date', example: '2026-12-14' })
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  bookingDate!: string;

  @ApiProperty({
    format: 'uuid',
    description: 'Open invoice that receives the credit.',
  })
  @IsUUID('4')
  targetInvoiceId!: string;

  @ApiProperty({
    example: '60.00',
    description: 'EUR, up to credit and open amount.',
  })
  @Matches(/^\d{1,8}(\.\d{1,2})?$/)
  amount!: string;
}

/** AUT-2925: use credit without an invoice for this invoice. */
export class RecordAdvanceOffsetDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  idempotencyKey!: string;

  @ApiProperty({ format: 'date', example: '2026-12-14' })
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  bookingDate!: string;

  @ApiProperty({
    example: '60.00',
    description: 'EUR, up to credit and open amount.',
  })
  @Matches(/^\d{1,8}(\.\d{1,2})?$/)
  amount!: string;
}

export class AdvanceCandidateDto {
  @ApiProperty() id!: string;
  @ApiProperty({ format: 'date' }) receivedOn!: string;
  @ApiProperty({ type: String, nullable: true }) referenceText!: string | null;
  @ApiProperty() remainingAmount!: string;
  @ApiProperty({ description: 'Credit, but not more than the open amount.' })
  suggestedAmount!: string;
}

export class AdvanceCandidatesDto {
  @ApiProperty({ type: [AdvanceCandidateDto] })
  items!: AdvanceCandidateDto[];
}
