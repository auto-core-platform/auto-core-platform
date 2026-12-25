import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { EInvoiceCustomerType, EInvoiceReleaseGate } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import {
  E_INVOICE_ADDRESS_SCHEMES,
  E_INVOICE_PAYMENT_MEANS,
  E_INVOICE_PROFILE_CODES,
  E_INVOICE_SELLER_FIELDS,
} from '../e-invoice-seller.js';
import type { EInvoiceSellerField } from '../e-invoice-seller.js';
import { E_INVOICE_RELEASE_GATES } from '../e-invoice-release-gates.js';

/** A blank input clears the value. */
const blankToNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;

class AddressFieldsDto {
  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(blankToNull)
  @IsOptional()
  @IsString()
  @MaxLength(254)
  electronic_address?: string | null;

  @ApiPropertyOptional({
    enum: E_INVOICE_ADDRESS_SCHEMES,
    nullable: true,
  })
  @Transform(blankToNull)
  @IsOptional()
  @IsIn(E_INVOICE_ADDRESS_SCHEMES)
  electronic_address_scheme?: string | null;
}

export class UpdateEInvoiceSellerDto extends AddressFieldsDto {
  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(blankToNull)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  seller_contact_name?: string | null;

  @ApiPropertyOptional({ enum: E_INVOICE_PAYMENT_MEANS, nullable: true })
  @Transform(blankToNull)
  @IsOptional()
  @IsIn(E_INVOICE_PAYMENT_MEANS)
  payment_means_code?: string | null;

  @ApiProperty({ enum: E_INVOICE_PROFILE_CODES, isArray: true })
  @IsArray()
  @ArrayUnique()
  @IsIn(E_INVOICE_PROFILE_CODES, { each: true })
  profile_codes!: string[];

  @ApiProperty()
  @IsBoolean()
  enabled!: boolean;
}

export class EInvoiceSellerResponseDto {
  @ApiProperty() entitled!: boolean;
  @ApiProperty() enabled!: boolean;
  @ApiProperty({ type: [String] }) profile_codes!: string[];
  @ApiProperty({ type: String, nullable: true })
  seller_contact_name!: string | null;
  @ApiProperty({ type: String, nullable: true })
  electronic_address!: string | null;
  @ApiProperty({ type: String, nullable: true })
  electronic_address_scheme!: string | null;
  @ApiProperty({ type: String, nullable: true })
  payment_means_code!: string | null;
  @ApiProperty({ enum: E_INVOICE_SELLER_FIELDS, isArray: true })
  missing_fields!: EInvoiceSellerField[];
  @ApiProperty({ enum: E_INVOICE_RELEASE_GATES, isArray: true })
  missing_gates!: EInvoiceReleaseGate[];
}

export class UpsertEInvoiceRecipientDto extends AddressFieldsDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  legal_entity_id!: string;

  @ApiProperty({ enum: EInvoiceCustomerType })
  @IsEnum(EInvoiceCustomerType)
  customer_type!: EInvoiceCustomerType;

  @ApiPropertyOptional({ enum: E_INVOICE_PROFILE_CODES, nullable: true })
  @Transform(blankToNull)
  @IsOptional()
  @IsIn(E_INVOICE_PROFILE_CODES)
  required_profile?: string | null;

  @ApiPropertyOptional({ enum: E_INVOICE_PROFILE_CODES, nullable: true })
  @Transform(blankToNull)
  @IsOptional()
  @IsIn(E_INVOICE_PROFILE_CODES)
  preferred_profile?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(blankToNull)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  buyer_reference?: string | null;
}

export class EInvoiceRecipientDto {
  @ApiProperty() legal_entity_id!: string;
  @ApiProperty({ enum: EInvoiceCustomerType })
  customer_type!: EInvoiceCustomerType;
  @ApiProperty({ type: String, nullable: true })
  required_profile!: string | null;
  @ApiProperty({ type: String, nullable: true })
  preferred_profile!: string | null;
  @ApiProperty({ type: String, nullable: true })
  electronic_address!: string | null;
  @ApiProperty({ type: String, nullable: true })
  electronic_address_scheme!: string | null;
  @ApiProperty({ type: String, nullable: true })
  buyer_reference!: string | null;
}

export class EInvoiceSellerOptionDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
}

export class EInvoiceRecipientsResponseDto {
  @ApiProperty({
    description: 'False while no company of the tenant uses e-invoicing.',
  })
  available!: boolean;
  @ApiProperty({ type: [EInvoiceSellerOptionDto] })
  sellers!: EInvoiceSellerOptionDto[];
  @ApiProperty({ type: [EInvoiceRecipientDto] })
  recipients!: EInvoiceRecipientDto[];
}

export class UpdateInvoiceEInvoiceDto extends AddressFieldsDto {
  @ApiPropertyOptional({ enum: E_INVOICE_PROFILE_CODES, nullable: true })
  @Transform(blankToNull)
  @IsOptional()
  @IsIn(E_INVOICE_PROFILE_CODES)
  e_invoice_profile?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(blankToNull)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  buyer_reference?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(blankToNull)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  purchase_order_reference?: string | null;
}

export class InvoiceEInvoiceValuesDto {
  @ApiProperty({ type: String, nullable: true })
  e_invoice_profile!: string | null;
  @ApiProperty({ type: String, nullable: true })
  electronic_address!: string | null;
  @ApiProperty({ type: String, nullable: true })
  electronic_address_scheme!: string | null;
  @ApiProperty({ type: String, nullable: true })
  buyer_reference!: string | null;
  @ApiProperty({ type: String, nullable: true })
  purchase_order_reference!: string | null;
}

export class InvoiceEInvoiceResponseDto {
  @ApiProperty({
    description: 'False while neither the seller nor the draft uses it.',
  })
  relevant!: boolean;
  @ApiProperty({ enum: EInvoiceCustomerType, nullable: true })
  customer_type!: EInvoiceCustomerType | null;
  @ApiProperty({ type: InvoiceEInvoiceValuesDto })
  overrides!: InvoiceEInvoiceValuesDto;
  @ApiProperty({
    type: InvoiceEInvoiceValuesDto,
    description:
      'What the recipient record contributes where no override is set.',
  })
  defaults!: InvoiceEInvoiceValuesDto;
}
