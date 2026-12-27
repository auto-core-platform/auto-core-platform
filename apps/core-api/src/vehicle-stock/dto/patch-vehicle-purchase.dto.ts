import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  Matches,
} from 'class-validator';
import { MaxVehiclePrice } from './vehicle-price-limit.js';
import { Transform, Type } from 'class-transformer';
import {
  VehicleInventoryRole,
  VehiclePurchaseSellerType,
  VehiclePurchaseTaxBasis,
} from '@prisma/client';
import { PICKERL_MONTH_PATTERN } from '../vehicle-purchase.pickerl.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const normalizeVin = ({ value }: { value: unknown }) =>
  typeof value === 'string'
    ? value.replace(/[\s-]+/g, '').toUpperCase()
    : value;

export class PatchVehiclePurchaseDto {
  @ApiPropertyOptional({ enum: VehiclePurchaseSellerType })
  @IsOptional()
  @IsEnum(VehiclePurchaseSellerType)
  seller_type?: VehiclePurchaseSellerType;

  @ApiPropertyOptional()
  @IsOptional()
  @ValidateIf((_, value) => value != null)
  @IsUUID()
  vendor_id?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @ValidateIf((_, value) => value != null)
  @IsUUID()
  customer_id?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(normalizeVin)
  @IsString()
  vin?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  make?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trim)
  @IsString()
  model?: string;

  @ApiPropertyOptional()
  @Type(() => Number)
  @IsOptional()
  @IsInt()
  @Min(1900)
  @Max(2100)
  year?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  engine_code?: string;

  /** `null` clears an optional vehicle detail; a missing key leaves it unchanged. */
  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  plate?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  color?: string | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @Type(() => Number)
  @IsOptional()
  @IsInt()
  @Min(0)
  mileage?: number | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  key_number?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  registration_certificate_no?: string | null;

  @ApiPropertyOptional({ type: String, format: 'date', nullable: true })
  @IsOptional()
  @IsDateString()
  first_registration_date?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'AUT-3604: §57a sticker month as YYYY-MM.',
  })
  @IsOptional()
  @Matches(PICKERL_MONTH_PATTERN)
  pickerl_valid_until?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  fuel_type?: string | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @Type(() => Number)
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2000)
  power_kw?: number | null;

  @ApiPropertyOptional()
  @Type(() => Number)
  @IsOptional()
  @IsNumber()
  @Min(0.01)
  @MaxVehiclePrice()
  purchase_price?: number;

  @ApiPropertyOptional({
    enum: VehiclePurchaseTaxBasis,
    nullable: true,
    description:
      'AUT-3579: how the car was bought; required to receive it from a business.',
  })
  @IsOptional()
  @IsEnum(VehiclePurchaseTaxBasis)
  tax_basis?: VehiclePurchaseTaxBasis | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 100 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(100)
  seller_invoice_number?: string | null;

  @ApiPropertyOptional({ enum: ['USED', 'NEW', 'DEMO'] })
  @IsOptional()
  @IsIn(['USED', 'NEW', 'DEMO'])
  inventory_role?: VehicleInventoryRole;

  @ApiPropertyOptional()
  @IsOptional()
  @ValidateIf((_, value) => value != null)
  @IsUUID()
  location_id?: string | null;

  @ApiPropertyOptional({
    description: 'Target site ID to retarget vehicle purchase to (DRAFT only)',
  })
  @IsOptional()
  @IsUUID()
  site_id?: string;

  @ApiPropertyOptional({
    description: 'Alias for site_id',
  })
  @IsOptional()
  @IsUUID()
  siteId?: string;

  @ApiPropertyOptional({
    description: 'Expected site ID for optimistic concurrency checks',
  })
  @IsOptional()
  @IsUUID()
  expectedSiteId?: string;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description:
      'AUT-4568: NoVA contained in the purchase price; Austrian sites only, never changes price or margin VAT.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @MaxVehiclePrice()
  contained_nova_amount?: number | null;
}
