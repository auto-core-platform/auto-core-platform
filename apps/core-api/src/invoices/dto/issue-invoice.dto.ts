import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { CustomerBlockOverrideDto } from '../../common/dto/customer-block-override.dto.js';

export class IssueInvoiceDto extends CustomerBlockOverrideDto {
  @ApiPropertyOptional({
    maxLength: 500,
    description:
      'AUT-4588: owner and admin issue without the payer numbers, with this reason.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  payerReferenceOverrideReason?: string;
}
