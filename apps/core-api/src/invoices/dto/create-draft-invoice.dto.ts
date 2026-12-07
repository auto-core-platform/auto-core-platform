import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

export class CreateDraftInvoiceDto {
  @ApiProperty({ example: 'workshop-order-id' })
  @IsUUID()
  @IsNotEmpty()
  workshopOrderId!: string;

  @ApiPropertyOptional({
    maxLength: 500,
    description:
      'AUT-2023: reason to invoice although the estimate (KVA) was not approved by the customer.',
  })
  @IsString()
  @MaxLength(500)
  @IsOptional()
  estimateOverrideReason?: string;
}
