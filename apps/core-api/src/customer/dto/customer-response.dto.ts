import { ApiProperty } from '@nestjs/swagger';
import {
  CustomerBlockLevel,
  CustomerSalutation,
  CustomerType,
  DisplayLanguage,
  CustomerPaymentMode,
} from '@prisma/client';
import { DryRunMetaDto } from '../../dry-run/dto/dry-run-response.dto.js';
import {
  ApiFurtherPhones,
  type CustomerPhoneNumberDto,
} from './customer-phone-number.dto.js';
import { LegacyIdDto } from '../../common/dto/legacy-id.dto.js';
import {
  ApiCreditLimit,
  ApiPaymentMode,
} from './customer-payment-fields.decorators.js';

export class CustomerResponseDto extends DryRunMetaDto {
  @ApiProperty({ type: () => [LegacyIdDto], required: false, readOnly: true })
  legacy_ids?: LegacyIdDto[];

  @ApiProperty()
  id!: string;

  @ApiProperty({
    type: [String],
    required: false,
    readOnly: true,
    description: 'Only in the picker list (`picker=true`).',
  })
  vehicle_plates?: string[];

  @ApiProperty({ enum: CustomerType })
  type!: CustomerType;

  @ApiProperty({ type: String, required: false, nullable: true })
  company_name?: string | null;

  @ApiProperty()
  first_name!: string;

  @ApiProperty()
  last_name!: string;

  @ApiProperty({ type: String, required: false, nullable: true })
  email?: string | null;

  @ApiProperty({
    type: Boolean,
    required: false,
    description: 'System customer for sales without customer data.',
  })
  is_walk_in?: boolean;

  @ApiProperty({ type: Boolean, required: false })
  contact_email_ok?: boolean;

  @ApiProperty({ type: String, required: false, nullable: true })
  phone?: string | null;

  @ApiFurtherPhones()
  further_phones?: CustomerPhoneNumberDto[];

  @ApiProperty({ type: String, required: false, nullable: true })
  vat_id?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  default_bill_to_customer_id?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  labor_price_group_id?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  parts_price_group_id?: string | null;

  @ApiProperty({ required: false })
  show_parts_discount?: boolean;

  @ApiProperty({ type: Boolean, required: false })
  is_warranty_payer?: boolean;

  @ApiProperty({ required: false })
  vat_flat_rate_farmer?: boolean;

  @ApiProperty({ required: false })
  requires_order_number?: boolean;

  @ApiProperty({ required: false })
  requires_approval?: boolean;

  @ApiProperty({
    required: false,
    description:
      'Monthly collective invoice for counter sales. Only present while the platform flag is on.',
  })
  counter_collective_billing?: boolean;

  @ApiProperty({ type: String, required: false, nullable: true })
  address_street?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  address_city?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  address_zip?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  address_country?: string | null;

  @ApiProperty({
    enum: DisplayLanguage,
    enumName: 'DisplayLanguage',
    required: false,
    nullable: true,
  })
  preferred_language?: DisplayLanguage | null;

  @ApiProperty({
    enum: CustomerBlockLevel,
    enumName: 'CustomerBlockLevel',
    required: false,
  })
  block_level?: CustomerBlockLevel;

  @ApiProperty({ type: String, required: false, nullable: true })
  block_reason?: string | null;

  @ApiProperty({ type: Number, required: false, nullable: true })
  payment_terms_days?: number | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  payment_terms_text?: string | null;

  @ApiPaymentMode()
  payment_mode?: CustomerPaymentMode | null;

  @ApiCreditLimit()
  credit_limit?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  parts_discount_percent?: string | null;

  @ApiProperty({
    enum: CustomerSalutation,
    enumName: 'CustomerSalutation',
    required: false,
    nullable: true,
  })
  salutation?: CustomerSalutation | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  title?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  title_suffix?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  letter_salutation?: string | null;

  @ApiProperty({
    type: Object,
    additionalProperties: true,
    required: false,
  })
  custom_fields?: Record<string, unknown>;

  @ApiProperty({ type: String, required: false, nullable: true })
  legacy_restricted_at?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  legacy_restricted_reason?: string | null;

  @ApiProperty({ required: false })
  createdAt?: Date;

  @ApiProperty({ required: false })
  updatedAt?: Date;
}
