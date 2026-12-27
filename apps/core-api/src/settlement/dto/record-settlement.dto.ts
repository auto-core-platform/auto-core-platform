import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';

export class RecordSettlementDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  idempotencyKey!: string;

  @ApiProperty({ enum: ['CASH', 'CARD'] })
  @IsIn(['CASH', 'CARD'])
  method!: 'CASH' | 'CARD';

  @ApiPropertyOptional({
    example: '700.00',
    description:
      'EUR, up to the open amount. Omit to collect the whole open amount.',
  })
  @IsOptional()
  @IsString()
  @Matches(/^\d{1,8}(\.\d{1,2})?$/)
  amount?: string;

  @ApiPropertyOptional({ maxLength: 40, description: 'Trimmed, not blank.' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(40)
  externalReceiptNumber?: string;

  @ApiPropertyOptional({ format: 'date' })
  @IsOptional()
  @ValidateIf((_, value) => value != null && value !== '')
  @IsDateString()
  externalReceiptDate?: string;

  @ApiPropertyOptional({
    description:
      'Book although the receipt date or number raised PAYMENT_CONFIRMATION_REQUIRED.',
  })
  @IsOptional()
  @IsBoolean()
  confirmWarnings?: boolean;
}

export class ReconcileSettlementDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  idempotencyKey!: string;
}

export class CancelFiscalReceiptDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID('4')
  idempotencyKey!: string;
}
