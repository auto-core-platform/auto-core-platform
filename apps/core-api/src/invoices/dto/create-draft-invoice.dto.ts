import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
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

  @ApiPropertyOptional({
    description:
      'AUT-4590: bill recall work to the customer although the manufacturer normally pays.',
  })
  @IsBoolean()
  @IsOptional()
  recallBillingConfirmed?: boolean;
}
