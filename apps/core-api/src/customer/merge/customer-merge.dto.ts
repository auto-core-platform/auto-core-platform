import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DisplayLanguage, CustomerPaymentMode } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { CustomerPhoneNumberDto } from '../dto/customer-phone-number.dto.js';

const SIDES = ['source', 'target'] as const;
type Side = (typeof SIDES)[number];

export class CustomerMergeFieldSourcesDto {
  @ApiPropertyOptional({ enum: SIDES })
  @IsOptional()
  @IsIn(SIDES)
  name?: Side;

  @ApiPropertyOptional({ enum: SIDES })
  @IsOptional()
  @IsIn(SIDES)
  email?: Side;

  @ApiPropertyOptional({ enum: SIDES })
  @IsOptional()
  @IsIn(SIDES)
  phone?: Side;

  @ApiPropertyOptional({ enum: SIDES })
  @IsOptional()
  @IsIn(SIDES)
  address?: Side;

  @ApiPropertyOptional({ enum: SIDES })
  @IsOptional()
  @IsIn(SIDES)
  vatId?: Side;

  @ApiPropertyOptional({ enum: SIDES })
  @IsOptional()
  @IsIn(SIDES)
  paymentTerms?: Side;

  @ApiPropertyOptional({ enum: SIDES })
  @IsOptional()
  @IsIn(SIDES)
  language?: Side;
}

export class MergeCustomerDto {
  @ApiProperty({ description: 'The record that stays.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  targetCustomerId!: string;

  @ApiPropertyOptional({ type: CustomerMergeFieldSourcesDto })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => CustomerMergeFieldSourcesDto)
  fieldSources?: CustomerMergeFieldSourcesDto;
}

export class CustomerMergeRecordCountsDto {
  @ApiProperty() vehicles!: number;
  @ApiProperty() workshopOrders!: number;
  @ApiProperty() salesOrders!: number;
  @ApiProperty() invoices!: number;
  @ApiProperty() legacyDocuments!: number;
  @ApiProperty() tyreSets!: number;
  @ApiProperty() notes!: number;
}

/**
 * Only what the dialog compares. Not the full customer: `custom_fields` holds hidden keys that the
 * customer reads mask.
 */
export class CustomerMergeMasterDataDto {
  @ApiProperty() id!: string;

  @ApiProperty({ type: String, nullable: true })
  company_name!: string | null;

  @ApiProperty({ type: String, nullable: true })
  title!: string | null;

  @ApiProperty() first_name!: string;

  @ApiProperty() last_name!: string;

  @ApiProperty({ type: String, nullable: true })
  title_suffix!: string | null;

  @ApiProperty({ type: String, nullable: true })
  email!: string | null;

  @ApiProperty({ type: String, nullable: true })
  phone!: string | null;

  @ApiProperty({ type: String, nullable: true })
  address_street!: string | null;

  @ApiProperty({ type: String, nullable: true })
  address_zip!: string | null;

  @ApiProperty({ type: String, nullable: true })
  address_city!: string | null;

  @ApiProperty({ type: String, nullable: true })
  vat_id!: string | null;

  @ApiProperty({ type: Number, nullable: true })
  payment_terms_days!: number | null;

  @ApiProperty({ type: String, nullable: true })
  payment_terms_text!: string | null;

  @ApiProperty({
    enum: CustomerPaymentMode,
    enumName: 'CustomerPaymentMode',
    nullable: true,
  })
  payment_mode!: CustomerPaymentMode | null;

  @ApiProperty({ type: String, nullable: true })
  credit_limit!: string | null;

  @ApiProperty({ type: String, nullable: true })
  parts_discount_percent!: string | null;

  @ApiProperty({
    enum: DisplayLanguage,
    enumName: 'DisplayLanguage',
    nullable: true,
  })
  preferred_language!: DisplayLanguage | null;
}

export class CustomerMergePartyDto {
  @ApiProperty({ type: CustomerMergeMasterDataDto })
  customer!: CustomerMergeMasterDataDto;

  @ApiProperty({ type: CustomerMergeRecordCountsDto })
  counts!: CustomerMergeRecordCountsDto;
}

export class CustomerMergePhoneDto extends CustomerPhoneNumberDto {
  @ApiProperty({ enum: SIDES, description: 'The record it comes from.' })
  side!: Side;
}

export class CustomerMergePreviewDto {
  @ApiProperty({ type: CustomerMergePartyDto })
  source!: CustomerMergePartyDto;

  @ApiProperty({ type: CustomerMergePartyDto })
  target!: CustomerMergePartyDto;

  @ApiProperty({ type: CustomerMergeFieldSourcesDto })
  defaultFieldSources!: CustomerMergeFieldSourcesDto;

  @ApiProperty({
    type: [CustomerMergePhoneDto],
    description:
      'All different numbers after the merge with the default sources, preferred first. Also more than `phoneLimit`.',
  })
  phones!: CustomerMergePhoneDto[];

  @ApiProperty({ description: 'Numbers a customer may have without a merge.' })
  phoneLimit!: number;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Error code that would refuse this merge, if any.',
  })
  blockedBy!: string | null;
}

export class CustomerMergeResultDto {
  @ApiProperty() targetCustomerId!: string;
}
