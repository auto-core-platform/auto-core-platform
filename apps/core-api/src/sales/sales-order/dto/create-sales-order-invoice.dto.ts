import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateSalesOrderInvoiceDto {
  @ApiPropertyOptional({
    description:
      'AUT-4520: reason to invoice an order that is not completed above the credit limit of the customer; it is logged.',
  })
  @IsString()
  @MaxLength(500)
  @IsOptional()
  creditLimitReason?: string;
}
