import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsNotEmpty,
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
}

export class ReverseTransferPaymentDto {
  @ApiProperty({ maxLength: 500, description: 'Trimmed, not empty.' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}
