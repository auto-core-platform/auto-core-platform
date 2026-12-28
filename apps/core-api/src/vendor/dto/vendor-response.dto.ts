import {
  VENDOR_HISTORY_FIELDS,
  type VendorHistoryField,
} from '../vendor-history.js';
import { ApiProperty } from '@nestjs/swagger';
import { PurchaseCostType } from '@prisma/client';
import { ListCursorPageMetaDto } from '../../common/dto/list-cursor-response.dto.js';
import { PaginationMetaDto } from '../../common/dto/paginated-response.dto.js';
import { BrandResponseDto } from '../../brand/dto/brand-response.dto.js';
import {
  VENDOR_ADDRESS_KINDS,
  type VendorAddressKind,
} from '../vendor-delivery.js';
import type { VendorMatchReason } from '../vendor-duplicate.js';

export class VendorContactResponseDto {
  @ApiProperty()
  name!: string;

  @ApiProperty({ type: String, nullable: true, required: false })
  role?: string | null;

  @ApiProperty({ type: String, nullable: true, required: false })
  phone?: string | null;

  @ApiProperty({ type: String, nullable: true, required: false })
  email?: string | null;
}

export class VendorSearchMatchDto {
  @ApiProperty({
    enum: ['contact', 'phone', 'ownCustomerNumber', 'vatId', 'address', 'iban'],
  })
  field!:
    'contact' | 'phone' | 'ownCustomerNumber' | 'vatId' | 'address' | 'iban';

  @ApiProperty()
  value!: string;
}

export class VendorExtraAddressResponseDto {
  @ApiProperty({
    enum: VENDOR_ADDRESS_KINDS,
    enumName: 'VendorAddressKind',
  })
  kind!: VendorAddressKind;

  @ApiProperty({ type: String, nullable: true, required: false })
  label?: string | null;

  @ApiProperty({ type: String, nullable: true, required: false })
  street?: string | null;

  @ApiProperty({ type: String, nullable: true, required: false })
  zip?: string | null;

  @ApiProperty({ type: String, nullable: true, required: false })
  city?: string | null;

  @ApiProperty({ type: String, nullable: true, required: false })
  country?: string | null;
}

export class VendorResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ type: String, nullable: true })
  email!: string | null;

  @ApiProperty({ type: String, nullable: true })
  account_number!: string | null;

  @ApiProperty({ type: String, nullable: true, required: false })
  phone?: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    required: false,
    description: 'Our customer number at this supplier (AUT-1831)',
  })
  own_customer_number?: string | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    required: false,
    description: 'Days until an open transport claim is followed up (AUT-4603)',
  })
  claim_follow_up_days?: number | null;

  @ApiProperty({ type: [VendorContactResponseDto], required: false })
  contacts?: VendorContactResponseDto[];

  @ApiProperty({ type: String, nullable: true, required: false })
  iban?: string | null;

  @ApiProperty({ type: String, nullable: true, required: false })
  bic?: string | null;

  @ApiProperty({ type: Number, nullable: true, required: false })
  payment_term_days?: number | null;

  @ApiProperty({ type: Number, nullable: true, required: false })
  skonto_days?: number | null;

  @ApiProperty({
    type: String,
    nullable: true,
    required: false,
    description: 'Decimal string',
  })
  skonto_percent?: string | null;

  @ApiProperty({
    enum: PurchaseCostType,
    enumName: 'PurchaseCostType',
    nullable: true,
    required: false,
  })
  default_cost_type?: PurchaseCostType | null;

  @ApiProperty({ description: 'false = deactivated (AUT-1835)' })
  is_active!: boolean;

  @ApiProperty({ type: String, nullable: true, required: false })
  address_street?: string | null;

  @ApiProperty({ type: String, nullable: true, required: false })
  address_zip?: string | null;

  @ApiProperty({ type: String, nullable: true, required: false })
  address_city?: string | null;

  @ApiProperty({ type: String, nullable: true, required: false })
  address_country?: string | null;

  @ApiProperty({ type: String, nullable: true, required: false })
  vat_id?: string | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    required: false,
    description: 'Usual delivery time in working days (AUT-3723)',
  })
  delivery_lead_days?: number | null;

  @ApiProperty({
    type: String,
    nullable: true,
    required: false,
    description: 'Order cut-off HH:MM, time of the ordering site',
  })
  order_cutoff_time?: string | null;

  @ApiProperty({ type: String, nullable: true, required: false })
  order_portal_url?: string | null;

  @ApiProperty({ type: [VendorExtraAddressResponseDto], required: false })
  extra_addresses?: VendorExtraAddressResponseDto[];

  @ApiProperty({
    type: Number,
    required: false,
    description:
      'Orders, bills, vehicle purchases and article mappings that block deleting the vendor',
  })
  linked_records_count?: number;

  @ApiProperty({
    type: VendorSearchMatchDto,
    nullable: true,
    required: false,
    description:
      'List search only: why the row matches when the name does not explain it',
  })
  search_match?: VendorSearchMatchDto | null;

  @ApiProperty({ type: [BrandResponseDto], required: false })
  supportedBrands?: BrandResponseDto[];

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export class VendorPaginatedResponseDto {
  @ApiProperty({ type: [VendorResponseDto] })
  data!: VendorResponseDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}

export class VendorCursorPageResponseDto {
  @ApiProperty({ type: [VendorResponseDto] })
  data!: VendorResponseDto[];

  @ApiProperty({ type: ListCursorPageMetaDto })
  meta!: ListCursorPageMetaDto;
}

export class VendorDuplicateCandidateDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ type: String, nullable: true })
  accountNumber!: string | null;

  @ApiProperty({
    enum: ['name', 'similarName', 'email', 'vatId', 'iban'],
    isArray: true,
  })
  matchedOn!: VendorMatchReason[];
}

export class VendorBankConfirmationResponseDto {
  @ApiProperty()
  contactName!: string;

  @ApiProperty({ description: 'Day of the phone call, YYYY-MM-DD' })
  confirmedOn!: string;
}

export class VendorHistoryChangeResponseDto {
  @ApiProperty({ enum: VENDOR_HISTORY_FIELDS })
  field!: VendorHistoryField;

  @ApiProperty({ description: 'False: only the changed field is logged' })
  hasValues!: boolean;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'IBAN and BIC masked',
  })
  oldValue!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'IBAN and BIC masked',
  })
  newValue!: string | null;
}

export class VendorHistoryEntryResponseDto {
  @ApiProperty({ enum: ['CREATE', 'UPDATE'] })
  action!: 'CREATE' | 'UPDATE';

  @ApiProperty({ type: String, nullable: true })
  actorName!: string | null;

  @ApiProperty({ type: String, nullable: true })
  actorEmail!: string | null;

  @ApiProperty()
  occurredAt!: Date;

  @ApiProperty({ type: [VendorHistoryChangeResponseDto] })
  changes!: VendorHistoryChangeResponseDto[];

  @ApiProperty({ type: VendorBankConfirmationResponseDto, nullable: true })
  confirmation!: VendorBankConfirmationResponseDto | null;
}

export class VendorOpenOrderSiteDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;
}

export class VendorOpenOrderItemDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ type: String, description: 'Decimal as string' })
  quantity!: string;

  @ApiProperty({ type: String, description: 'Decimal as string' })
  unit_cost!: string;
}

export class VendorOpenOrderResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  order_number!: string;

  @ApiProperty({ enum: ['DRAFT', 'SENT', 'PARTIAL', 'COMPLETED'] })
  status!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ type: VendorOpenOrderSiteDto, nullable: true })
  site!: VendorOpenOrderSiteDto | null;

  @ApiProperty({ type: [VendorOpenOrderItemDto] })
  items!: VendorOpenOrderItemDto[];
}

export class VendorOpenOrdersMetaDto {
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

export class VendorOpenOrdersResponseDto {
  @ApiProperty({ type: [VendorOpenOrderResponseDto] })
  data!: VendorOpenOrderResponseDto[];

  @ApiProperty({ type: VendorOpenOrdersMetaDto })
  meta!: VendorOpenOrdersMetaDto;
}
