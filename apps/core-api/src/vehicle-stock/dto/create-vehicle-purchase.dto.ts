import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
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

export class CreateVehiclePurchaseDto {
  @ApiProperty({ enum: VehiclePurchaseSellerType })
  @IsEnum(VehiclePurchaseSellerType)
  seller_type!: VehiclePurchaseSellerType;

  @ApiPropertyOptional()
  @ValidateIf((dto: CreateVehiclePurchaseDto) => dto.seller_type === 'VENDOR')
  @IsUUID()
  vendor_id?: string;

  @ApiPropertyOptional()
  @ValidateIf((dto: CreateVehiclePurchaseDto) => dto.seller_type === 'CUSTOMER')
  @IsUUID()
  customer_id?: string;

  @ApiProperty()
  @Transform(normalizeVin)
  @IsString()
  vin!: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  make!: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  model!: string;

  @ApiProperty()
  @Type(() => Number)
  @IsInt()
  @Min(1900)
  @Max(2100)
  year!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  engine_code?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  plate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  color?: string;

  @ApiPropertyOptional()
  @Type(() => Number)
  @IsOptional()
  @IsInt()
  @Min(0)
  mileage?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  key_number?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  registration_certificate_no?: string;

  @ApiPropertyOptional({ type: String, format: 'date' })
  @IsOptional()
  @IsDateString()
  first_registration_date?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'AUT-3604: §57a sticker month as YYYY-MM.',
  })
  @IsOptional()
  @Matches(PICKERL_MONTH_PATTERN)
  pickerl_valid_until?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  fuel_type?: string;

  @ApiPropertyOptional()
  @Type(() => Number)
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2000)
  power_kw?: number;

  @ApiProperty()
  @Type(() => Number)
  @IsNumber()
  @Min(0.01)
  @MaxVehiclePrice()
  purchase_price!: number;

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

  @ApiPropertyOptional({ enum: ['USED', 'NEW', 'DEMO'] })
  @IsOptional()
  @IsIn(['USED', 'NEW', 'DEMO'])
  inventory_role?: VehicleInventoryRole;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  location_id?: string;
}
