import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsOptional,
  IsUUID,
  Matches,
  ValidateNested,
} from 'class-validator';
import { RecordTransferPaymentDto } from './transfer-payment.dto.js';

export const MAX_TRANSFER_ALLOCATIONS = 100;

export class TransferAllocationDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  invoiceId!: string;

  @ApiProperty({
    example: '60.00',
    description: 'EUR, up to the open amount.',
  })
  @Matches(/^\d{1,8}(\.\d{1,2})?$/)
  amount!: string;
}

/** AUT-4208: one bank transfer of a customer, split over several open invoices. */
export class RecordCustomerTransferDto extends OmitType(
  RecordTransferPaymentDto,
  ['fromFinancer'],
) {
  @ApiProperty({
    type: [TransferAllocationDto],
    description: 'Share per invoice; the shares add up to `amount`.',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_TRANSFER_ALLOCATIONS)
  @ValidateNested({ each: true })
  @Type(() => TransferAllocationDto)
  allocations!: TransferAllocationDto[];

  @ApiPropertyOptional({
    description: 'Book although the date raised PAYMENT_CONFIRMATION_REQUIRED.',
  })
  @IsOptional()
  @IsBoolean()
  confirmWarnings?: boolean;
}

export class CustomerTransferResultDto {
  @ApiProperty({ type: [String], description: 'Invoices that got a payment.' })
  invoiceIds!: string[];
}

export class CustomerTransferCandidateDto {
  @ApiProperty() invoiceId!: string;
  @ApiProperty({ type: String, nullable: true }) invoiceNumber!: string | null;
  @ApiProperty({ format: 'date' }) dueDate!: string;
  @ApiProperty() outstanding!: string;
}

export class CustomerTransferCandidatesDto {
  @ApiProperty({
    type: [CustomerTransferCandidateDto],
    description: 'Oldest due date first.',
  })
  items!: CustomerTransferCandidateDto[];
}
