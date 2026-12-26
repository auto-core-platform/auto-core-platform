import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  VehicleInventoryRole,
  VehicleOrderCustomerChangeKind,
  VehicleOrderDateKind,
  VehicleOrderDateSource,
  VehicleOrderSignature,
  VehicleOrderStatus,
  VehiclePurchaseTaxBasis,
} from '@prisma/client';
import { IsCalendarDate } from '../../common/validation/calendar-date.js';
import { MaxVehiclePrice } from '../dto/vehicle-price-limit.js';

export const VEHICLE_ORDER_MAX_OPTIONS = 200;
const TEXT_MAX = 200;
const REASON_MAX = 500;

export const VEHICLE_ORDER_ROLES = [
  VehicleInventoryRole.NEW,
  VehicleInventoryRole.DEMO,
] as const;

export const VEHICLE_ORDER_TAX_BASES = [
  VehiclePurchaseTaxBasis.VAT_SHOWN,
  VehiclePurchaseTaxBasis.EU_TAX_FREE,
] as const;

export const VEHICLE_ORDER_VIEWS = [
  'open',
  'overdue',
  'arrives_this_month',
  'cancelled',
  'all',
] as const;
export type VehicleOrderView = (typeof VEHICLE_ORDER_VIEWS)[number];

export const VEHICLE_ORDER_KINDS = ['customer', 'stock'] as const;
export type VehicleOrderKind = (typeof VEHICLE_ORDER_KINDS)[number];

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** An emptied optional text clears the stored value. */
const trimToNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;

export class VehicleOrderOptionDto {
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 50 })
  @IsOptional()
  @Transform(trimToNull)
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  code?: string | null;

  @ApiProperty({ maxLength: TEXT_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(TEXT_MAX)
  text!: string;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @MaxVehiclePrice()
  list_price_net?: number | null;
}

/** Fields of an order besides make and model; `null` clears one. */
class VehicleOrderDetailsDto {
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: TEXT_MAX })
  @IsOptional()
  @Transform(trimToNull)
  @IsString()
  @MaxLength(TEXT_MAX)
  variant?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: TEXT_MAX })
  @IsOptional()
  @Transform(trimToNull)
  @IsString()
  @MaxLength(TEXT_MAX)
  color?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: TEXT_MAX })
  @IsOptional()
  @Transform(trimToNull)
  @IsString()
  @MaxLength(TEXT_MAX)
  interior?: string | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1900)
  @Max(2100)
  model_year?: number | null;

  @ApiPropertyOptional({ enum: VEHICLE_ORDER_ROLES })
  @ValidateIf((_dto, value) => value !== undefined)
  @IsIn(VEHICLE_ORDER_ROLES)
  inventory_role?: (typeof VEHICLE_ORDER_ROLES)[number];

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @MaxVehiclePrice()
  list_price_net?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @MaxVehiclePrice()
  expected_purchase_price_net?: number | null;

  @ApiPropertyOptional({ enum: VEHICLE_ORDER_TAX_BASES })
  @ValidateIf((_dto, value) => value !== undefined)
  @IsIn(VEHICLE_ORDER_TAX_BASES)
  expected_tax_basis?: (typeof VEHICLE_ORDER_TAX_BASES)[number];

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsUUID()
  vendor_id?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 100 })
  @IsOptional()
  @Transform(trimToNull)
  @IsString()
  @MaxLength(100)
  supplier_order_number?: string | null;

  @ApiPropertyOptional({
    type: [VehicleOrderOptionDto],
    maxItems: VEHICLE_ORDER_MAX_OPTIONS,
    description: 'Replaces all options of the order.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(VEHICLE_ORDER_MAX_OPTIONS)
  @ValidateNested({ each: true })
  @Type(() => VehicleOrderOptionDto)
  options?: VehicleOrderOptionDto[];
}

export class CreateVehicleOrderDto extends VehicleOrderDetailsDto {
  @ApiProperty({ maxLength: TEXT_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(TEXT_MAX)
  make!: string;

  @ApiProperty({ maxLength: TEXT_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(TEXT_MAX)
  model!: string;
}

export class UpdateVehicleOrderDto extends VehicleOrderDetailsDto {
  @ApiPropertyOptional({ maxLength: TEXT_MAX })
  @ValidateIf((_dto, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(TEXT_MAX)
  make?: string;

  @ApiPropertyOptional({ maxLength: TEXT_MAX })
  @ValidateIf((_dto, value) => value !== undefined)
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(TEXT_MAX)
  model?: string;
}

export class ChangeVehicleOrderDateDto {
  @ApiProperty({ enum: VehicleOrderDateKind })
  @IsEnum(VehicleOrderDateKind)
  kind!: VehicleOrderDateKind;

  @ApiProperty({ type: String, format: 'date' })
  @IsCalendarDate('VEHICLE_ORDER_DATE_INVALID')
  date!: string;

  @ApiPropertyOptional({
    maxLength: REASON_MAX,
    description: 'Required to change a promised date that is already set.',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(REASON_MAX)
  reason?: string;
}

export class CancelVehicleOrderDto {
  @ApiProperty({ maxLength: REASON_MAX })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(REASON_MAX)
  reason!: string;

  @ApiPropertyOptional({
    description: 'Required when a deposit is noted on the order.',
  })
  @IsOptional()
  @IsBoolean()
  deposit_checked?: boolean;
}

/** Gives the order to a customer, or changes what was agreed. */
export class SetVehicleOrderCustomerDto {
  @ApiProperty()
  @IsUUID()
  customer_id!: string;

  @ApiProperty({ type: Number, description: 'Required for a customer order.' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @MaxVehiclePrice()
  agreed_price_gross?: number | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsUUID()
  seller_employee_id?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: REASON_MAX })
  @IsOptional()
  @Transform(trimToNull)
  @IsString()
  @MaxLength(REASON_MAX)
  deposit_note?: string | null;
}

export class UploadVehicleOrderDocumentDto {
  @ApiProperty({ type: String, format: 'date' })
  @IsCalendarDate('VEHICLE_ORDER_DATE_INVALID')
  signed_on!: string;
}

export class VehicleOrderListQueryDto {
  @ApiPropertyOptional({ enum: VEHICLE_ORDER_KINDS })
  @IsOptional()
  @IsIn(VEHICLE_ORDER_KINDS)
  kind?: VehicleOrderKind;

  @ApiPropertyOptional({ enum: VEHICLE_ORDER_VIEWS })
  @IsOptional()
  @IsIn(VEHICLE_ORDER_VIEWS)
  view?: VehicleOrderView;

  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100000)
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class VehicleOrderRowDto {
  @ApiProperty() id!: string;
  @ApiProperty() order_number!: string;
  @ApiProperty({ enum: VehicleOrderStatus }) status!: VehicleOrderStatus;
  @ApiProperty() make!: string;
  @ApiProperty() model!: string;
  @ApiProperty({ type: String, nullable: true }) variant!: string | null;
  @ApiProperty({ type: String, nullable: true }) color!: string | null;
  @ApiProperty({ type: String, nullable: true }) vendor_name!: string | null;
  @ApiProperty({ type: String, nullable: true })
  supplier_order_number!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Empty for a stock order.',
  })
  customer_name!: string | null;
  @ApiProperty({ type: String, format: 'date', nullable: true })
  promised_date!: string | null;
  @ApiProperty({ type: String, format: 'date', nullable: true })
  expected_date!: string | null;
  @ApiProperty({
    enum: VehicleOrderDateKind,
    isArray: true,
    description:
      'The dates that lie before today in the time zone of the site.',
  })
  overdue!: VehicleOrderDateKind[];
  @ApiProperty({ description: 'The expected date is after the promised one.' })
  at_risk!: boolean;
}

export class VehicleOrderOptionResponseDto {
  @ApiProperty() id!: string;
  @ApiProperty({ type: String, nullable: true }) code!: string | null;
  @ApiProperty() text!: string;
  @ApiProperty({ type: String, nullable: true })
  list_price_net!: string | null;
}

export class VehicleOrderDateChangeDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: VehicleOrderDateKind }) kind!: VehicleOrderDateKind;
  @ApiProperty({ type: String, format: 'date', nullable: true })
  old_date!: string | null;
  @ApiProperty({ type: String, format: 'date' }) new_date!: string;
  @ApiProperty({ type: String, nullable: true }) reason!: string | null;
  @ApiProperty({ enum: VehicleOrderDateSource })
  source!: VehicleOrderDateSource;
  @ApiProperty({ type: String, nullable: true }) user_name!: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt!: string;
}

export class VehicleOrderDocumentDto {
  @ApiProperty() id!: string;
  @ApiProperty() version!: number;
  @ApiProperty({ type: String, format: 'date' }) signed_on!: string;
  @ApiProperty() size_bytes!: number;
  @ApiProperty({ description: 'Who signed this version.' })
  customer_name!: string;
  @ApiProperty({ type: String, nullable: true }) user_name!: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt!: string;
}

export class VehicleOrderCustomerChangeDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: VehicleOrderCustomerChangeKind })
  kind!: VehicleOrderCustomerChangeKind;
  @ApiProperty() customer_id!: string;
  @ApiProperty() customer_name!: string;
  @ApiProperty({ type: String, nullable: true }) reason!: string | null;
  @ApiProperty({ type: String, nullable: true }) user_name!: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) createdAt!: string;
}

export class VehicleOrderDetailDto extends VehicleOrderRowDto {
  @ApiProperty({ type: String, nullable: true }) customer_id!: string | null;
  @ApiProperty({ type: String, nullable: true })
  agreed_price_gross!: string | null;
  @ApiProperty({ type: String, nullable: true })
  seller_employee_id!: string | null;
  @ApiProperty({ type: String, format: 'date', nullable: true })
  contract_date!: string | null;
  @ApiProperty({ type: String, nullable: true }) deposit_note!: string | null;
  @ApiProperty({ enum: VehicleOrderSignature })
  signature_state!: VehicleOrderSignature;
  @ApiProperty({ type: [VehicleOrderDocumentDto] })
  documents!: VehicleOrderDocumentDto[];
  @ApiProperty({ type: [VehicleOrderCustomerChangeDto] })
  customer_changes!: VehicleOrderCustomerChangeDto[];
  @ApiProperty({ type: String, nullable: true }) interior!: string | null;
  @ApiProperty({ type: Number, nullable: true }) model_year!: number | null;
  @ApiProperty({ enum: VEHICLE_ORDER_ROLES })
  inventory_role!: VehicleInventoryRole;
  @ApiProperty({ type: String, nullable: true })
  list_price_net!: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Only for users who record purchases or read vehicle costs.',
  })
  expected_purchase_price_net?: string | null;
  @ApiProperty({ enum: VEHICLE_ORDER_TAX_BASES })
  expected_tax_basis!: VehiclePurchaseTaxBasis;
  @ApiProperty({ type: String, nullable: true }) vendor_id!: string | null;
  @ApiProperty({ type: String, nullable: true }) cancel_reason!: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  cancelled_at!: string | null;
  @ApiProperty({ type: [VehicleOrderOptionResponseDto] })
  options!: VehicleOrderOptionResponseDto[];
  @ApiProperty({ type: [VehicleOrderDateChangeDto] })
  date_changes!: VehicleOrderDateChangeDto[];
}

export class VehicleOrderListMetaDto {
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
}

export class VehicleOrderListDto {
  @ApiProperty({ type: [VehicleOrderRowDto] }) data!: VehicleOrderRowDto[];
  @ApiProperty({ type: VehicleOrderListMetaDto })
  meta!: VehicleOrderListMetaDto;
}
