import {
  CustomerBlockLevel,
  CustomerSalutation,
  CustomerType,
  InvoiceStatus,
  SalesOrderStatus,
  WorkshopOrderStatus,
  CustomerPaymentMode,
} from '@prisma/client';
import { ApiProperty } from '@nestjs/swagger';
import { CustomerVehiclePartyDto } from '../../vehicle/dto/vehicle-party.dto.js';
import { LegacyIdDto } from '../../common/dto/legacy-id.dto.js';
import {
  ApiCreditLimit,
  ApiPaymentMode,
} from './customer-payment-fields.decorators.js';
import { CustomerPhoneNumberDto } from './customer-phone-number.dto.js';

export class CustomerHistoryMetaDto {
  @ApiProperty()
  page!: number;

  @ApiProperty()
  pageSize!: number;

  @ApiProperty()
  totalCount!: number;

  @ApiProperty()
  pageCount!: number;

  @ApiProperty()
  hasMore!: boolean;
}

export class CustomerBillToSummaryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: CustomerType })
  type!: CustomerType;

  @ApiProperty({ type: String, required: false, nullable: true })
  company_name?: string | null;

  @ApiProperty()
  first_name!: string;

  @ApiProperty()
  last_name!: string;
}

export class CustomerDetailResponseDto {
  @ApiProperty({ type: () => [LegacyIdDto], readOnly: true })
  legacy_ids!: LegacyIdDto[];

  @ApiProperty()
  id!: string;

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

  @ApiProperty({ type: String, required: false, nullable: true })
  phone?: string | null;

  @ApiProperty({
    type: () => [CustomerPhoneNumberDto],
    description: 'All phone numbers, the preferred one (`phone`) first.',
  })
  phone_numbers!: CustomerPhoneNumberDto[];

  @ApiProperty({ type: String, required: false, nullable: true })
  vat_id?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  address_street?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  address_city?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  address_zip?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  address_country?: string | null;

  @ApiProperty({
    required: false,
    type: () => [VehicleSummaryDto],
    maxItems: 100,
  })
  vehicles?: VehicleSummaryDto[];

  @ApiProperty({
    required: false,
    type: () => [CustomerVehiclePartyDto],
    maxItems: 100,
    description:
      'Vehicles related to this customer by party role, newest first, including ended parties.',
  })
  vehicle_parties?: CustomerVehiclePartyDto[];

  @ApiProperty({
    required: false,
    type: [String],
    description:
      'Active controller legal entity IDs with existing communication state for this customer.',
  })
  communication_controller_legal_entity_ids?: string[];

  @ApiProperty({
    required: false,
    type: () => [SalesOrderSummaryDto],
    maxItems: 100,
  })
  sales_orders?: SalesOrderSummaryDto[];

  @ApiProperty({
    required: false,
    type: () => [WorkshopOrderSummaryDto],
    maxItems: 100,
  })
  workshop_orders?: WorkshopOrderSummaryDto[];

  @ApiProperty({
    required: false,
    type: () => [InvoiceSummaryDto],
    maxItems: 100,
  })
  invoices?: InvoiceSummaryDto[];

  @ApiProperty({
    required: false,
    type: () => [SalesOrderSummaryDto],
    maxItems: 100,
    description: 'All open sales orders, independent of the history page.',
  })
  open_sales_orders?: SalesOrderSummaryDto[];

  @ApiProperty({
    required: false,
    type: () => [WorkshopOrderSummaryDto],
    maxItems: 100,
    description: 'All open workshop orders, independent of the history page.',
  })
  open_workshop_orders?: WorkshopOrderSummaryDto[];

  @ApiProperty({ type: CustomerHistoryMetaDto })
  workshop_orders_meta!: CustomerHistoryMetaDto;

  @ApiProperty({ type: CustomerHistoryMetaDto })
  invoices_meta!: CustomerHistoryMetaDto;

  @ApiProperty({ type: String, required: false, nullable: true })
  legacy_restricted_at?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  legacy_restricted_reason?: string | null;

  @ApiProperty({ enum: CustomerBlockLevel })
  block_level!: CustomerBlockLevel;

  @ApiProperty({ type: String, required: false, nullable: true })
  block_reason?: string | null;

  @ApiProperty({ enum: CustomerSalutation, required: false, nullable: true })
  salutation?: CustomerSalutation | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  title?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  title_suffix?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  letter_salutation?: string | null;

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

  @ApiProperty({ type: String, required: false, nullable: true })
  default_bill_to_customer_id?: string | null;

  @ApiProperty({
    type: () => CustomerBillToSummaryDto,
    required: false,
    nullable: true,
  })
  default_bill_to_customer?: CustomerBillToSummaryDto | null;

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

  @ApiProperty({
    type: Object,
    additionalProperties: true,
    required: false,
  })
  custom_fields?: Record<string, unknown>;
}

export class VehicleSummaryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  make!: string;

  @ApiProperty()
  model!: string;

  @ApiProperty()
  year!: number;

  @ApiProperty({ type: String, required: false, nullable: true })
  vin?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  plate?: string | null;

  @ApiProperty({
    type: String,
    format: 'date',
    required: false,
    nullable: true,
  })
  first_registration_date?: string | null;

  @ApiProperty({ type: Number, required: false, nullable: true })
  mileage?: number | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  color?: string | null;
}

export class SalesOrderSummaryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  order_number!: string;

  @ApiProperty({ enum: SalesOrderStatus })
  status!: SalesOrderStatus;

  @ApiProperty()
  total_amount!: string;

  @ApiProperty()
  createdAt!: string;
}

export class WorkshopTaskLineItemSummaryDto {
  @ApiProperty()
  quantity!: string;

  @ApiProperty()
  unit_price!: string;
}

export class WorkshopTaskSummaryDto {
  @ApiProperty({
    required: false,
    type: () => [WorkshopTaskLineItemSummaryDto],
  })
  line_items?: WorkshopTaskLineItemSummaryDto[];
}

export class WorkshopOrderSummaryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: WorkshopOrderStatus })
  status!: WorkshopOrderStatus;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty({ type: String, required: false, nullable: true })
  vehicle_id?: string | null;

  @ApiProperty({ required: false, type: () => VehicleSummaryDto })
  vehicle?: VehicleSummaryDto;

  @ApiProperty({
    required: false,
    type: () => [WorkshopTaskSummaryDto],
  })
  tasks?: WorkshopTaskSummaryDto[];
}

export class InvoiceSummaryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ type: String, required: false, nullable: true })
  invoice_number!: string | null;

  @ApiProperty({ enum: InvoiceStatus })
  status!: InvoiceStatus;

  @ApiProperty()
  date!: string;

  @ApiProperty()
  total_gross!: string;
}
