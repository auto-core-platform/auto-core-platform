import {
  IsEnum,
  IsISO8601,
  IsNumber,
  IsOptional,
  Max,
  Min,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { DiscountType } from '@prisma/client';
import { CreateInvoiceDto } from './create-invoice.dto.js';

export class UpdateInvoiceDraftDto extends CreateInvoiceDto {
  @ApiPropertyOptional({
    format: 'date-time',
    description:
      '`updatedAt` of the draft the change is based on. A draft saved in the meantime is refused with 409 INVOICE_DRAFT_VERSION_STALE.',
  })
  @IsOptional()
  @IsISO8601()
  expectedUpdatedAt?: string;

  @ApiPropertyOptional({
    enum: DiscountType,
    enumName: 'DiscountType',
    nullable: true,
    description:
      'Discount on the whole invoice; null means none. Omitted keeps the stored one.',
  })
  @IsOptional()
  @IsEnum(DiscountType)
  globalDiscountType?: DiscountType | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99_999_999.99)
  globalDiscountValue?: number | null;
}
