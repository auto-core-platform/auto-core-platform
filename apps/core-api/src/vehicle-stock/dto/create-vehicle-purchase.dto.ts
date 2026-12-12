import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import { MaxVehiclePrice } from './vehicle-price-limit.js';
import { Transform, Type } from 'class-transformer';
import { VehiclePurchaseSellerType } from '@prisma/client';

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

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  location_id?: string;
}
