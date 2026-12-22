import { IsISO8601, IsOptional } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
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
}
