import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { InvoiceTaxCase } from '@prisma/client';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsISO8601,
  IsOptional,
} from 'class-validator';

export class SetInvoiceTaxCaseDto {
  @ApiProperty({ enum: InvoiceTaxCase, enumName: 'InvoiceTaxCase' })
  @IsEnum(InvoiceTaxCase)
  taxCase!: InvoiceTaxCase;

  @ApiPropertyOptional({ enum: ['VALID', 'INVALID'], nullable: true })
  @IsOptional()
  @IsIn(['VALID', 'INVALID'])
  viesResult?: 'VALID' | 'INVALID' | null;

  @ApiPropertyOptional({ format: 'date', nullable: true, type: String })
  @IsOptional()
  @IsISO8601({ strict: true })
  viesCheckedOn?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  viesMissingConfirmed?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  proofPresent?: boolean;

  @ApiPropertyOptional({
    format: 'date-time',
    description:
      'Invoice drafts only: `updatedAt` of the edited draft. A newer draft is refused with 409 INVOICE_DRAFT_VERSION_STALE.',
  })
  @IsOptional()
  @IsISO8601()
  expectedUpdatedAt?: string;
}

export class TaxCaseOptionDto {
  @ApiProperty({ enum: InvoiceTaxCase, enumName: 'InvoiceTaxCase' })
  taxCase!: InvoiceTaxCase;

  @ApiProperty({ type: [String], description: 'Unmet conditions' })
  missing!: string[];
}

export class InvoiceTaxCaseViewDto {
  @ApiProperty({ enum: InvoiceTaxCase, enumName: 'InvoiceTaxCase' })
  taxCase!: InvoiceTaxCase;

  @ApiProperty({ enum: InvoiceTaxCase, enumName: 'InvoiceTaxCase' })
  suggestion!: InvoiceTaxCase;

  @ApiProperty({ type: [TaxCaseOptionDto] })
  options!: TaxCaseOptionDto[];

  @ApiProperty({ type: String, nullable: true })
  sellerVatId!: string | null;

  @ApiProperty({ type: String, nullable: true })
  customerVatId!: string | null;

  @ApiProperty({ type: String, nullable: true, enum: ['VALID', 'INVALID'] })
  viesResult!: 'VALID' | 'INVALID' | null;

  @ApiProperty({ type: String, nullable: true, format: 'date' })
  viesCheckedOn!: string | null;

  @ApiProperty()
  viesMissingConfirmed!: boolean;

  @ApiProperty()
  proofPresent!: boolean;

  @ApiProperty({
    type: String,
    nullable: true,
    format: 'date-time',
    description:
      'Invoice drafts only: the version of the draft after this read or save.',
  })
  draftUpdatedAt!: string | null;
}
