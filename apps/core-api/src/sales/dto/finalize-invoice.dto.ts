import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';
import { CustomerBlockOverrideDto } from '../../common/dto/customer-block-override.dto.js';

export class FinalizeInvoiceDto extends CustomerBlockOverrideDto {
  @ApiPropertyOptional({
    description:
      'Confirms that ordered quantity the invoice does not bill is dropped. Without it such an invoice is refused with 409 SALES_ORDER_QUANTITY_UNBILLED.',
  })
  @IsOptional()
  @IsBoolean()
  dropUnbilledQuantity?: boolean;

  @ApiPropertyOptional({
    description:
      'Confirms unusual dates (supply date in the future or older than 12 months, hand-set due date more than 180 days ahead). Without it such an invoice is refused with 409 INVOICE_DATES_UNCONFIRMED.',
  })
  @IsOptional()
  @IsBoolean()
  confirmUnusualDates?: boolean;
}
