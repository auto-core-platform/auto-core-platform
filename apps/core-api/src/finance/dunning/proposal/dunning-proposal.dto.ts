import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  IsUUID,
} from 'class-validator';

const toList = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.split(',').filter(Boolean) : value;

const MAX_EXCLUDED = 500;

export class DunningProposalQueryDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  legalEntityId!: string;

  @ApiPropertyOptional({
    type: [String],
    description: 'Invoices deselected in the proposal (comma separated).',
  })
  @IsOptional()
  @Transform(toList)
  @IsArray()
  @ArrayMaxSize(MAX_EXCLUDED)
  @IsString({ each: true })
  excludeInvoiceIds?: string[];

  @ApiPropertyOptional({
    type: [String],
    description: 'Customers deselected in the proposal (comma separated).',
  })
  @IsOptional()
  @Transform(toList)
  @IsArray()
  @ArrayMaxSize(MAX_EXCLUDED)
  @IsString({ each: true })
  excludeCustomerIds?: string[];
}

export class DunningProposalPositionDto {
  @ApiProperty() invoiceId!: string;
  @ApiProperty({ nullable: true, type: String }) invoiceNumber!: string | null;
  @ApiProperty({ description: 'YYYY-MM-DD (Europe/Vienna).' })
  invoiceDate!: string;
  @ApiProperty({ description: 'YYYY-MM-DD (Europe/Vienna).' })
  dueDate!: string;
  @ApiProperty() daysOverdue!: number;
  @ApiProperty({ description: 'Level of this position.' }) level!: number;
  @ApiProperty({ description: 'Decimal string, EUR.' }) outstanding!: string;
  @ApiProperty({
    description: 'Proposal value only: no VAT, never part of outstanding.',
  })
  fee!: string;
}

export class DunningProposalNoticeDto {
  @ApiProperty() customerId!: string;
  @ApiProperty() customerName!: string;
  @ApiProperty() customerType!: string;
  @ApiProperty({ description: 'Highest position level.' }) level!: number;
  @ApiProperty() outstandingTotal!: string;
  @ApiProperty({
    description: 'Position fees plus the notice fee; shown apart.',
  })
  feeTotal!: string;
  @ApiProperty({
    description:
      'Invoices without a fee because the customer is not in default yet (German companies only).',
  })
  feeWithheldCount!: number;
  @ApiProperty({ description: 'Customer has an overpayment (no offsetting).' })
  hasCredit!: boolean;
  @ApiProperty({ type: [DunningProposalPositionDto] })
  positions!: DunningProposalPositionDto[];
}

export class DunningPaymentTermMissingDto {
  @ApiProperty() invoiceId!: string;
  @ApiProperty({ nullable: true, type: String }) invoiceNumber!: string | null;
  @ApiProperty() customerId!: string;
}

export class DunningProposalDto {
  @ApiProperty({ description: 'Reference day, YYYY-MM-DD (Europe/Vienna).' })
  referenceDay!: string;
  @ApiProperty() legalEntityId!: string;
  @ApiProperty({ type: [DunningProposalNoticeDto] })
  notices!: DunningProposalNoticeDto[];
  @ApiProperty({ type: [DunningPaymentTermMissingDto] })
  paymentTermMissing!: DunningPaymentTermMissingDto[];
}

export class DunningDueSummaryDto {
  @ApiProperty({ description: 'Notices (letters) due today.' })
  noticeCount!: number;
  @ApiProperty({ description: 'Invoices on those notices.' })
  invoiceCount!: number;
  @ApiProperty({ description: 'Decimal string, EUR.' })
  outstandingTotal!: string;
}
