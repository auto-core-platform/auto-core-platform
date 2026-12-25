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
}
