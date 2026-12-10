import {
  IsString,
  IsNotEmpty,
  IsEmail,
  IsArray,
  IsInt,
  IsOptional,
  IsNumber,
  Max,
  MaxLength,
  Min,
  ValidateNested,
  ArrayMaxSize,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';
import { VendorContactDto } from './create-vendor.dto.js';

export class UpdateVendorDto {
  @IsString()
  @IsNotEmpty()
  @IsOptional()
  name?: string;

  @IsEmail()
  @IsNotEmpty()
  @IsOptional()
  email?: string;

  @IsString()
  @IsNotEmpty()
  @IsOptional()
  accountNumber?: string;

  @IsString()
  @MaxLength(40)
  @IsOptional()
  phone?: string | null;

  @ApiProperty({ type: () => [VendorContactDto], required: false })
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => VendorContactDto)
  @IsOptional()
  contacts?: VendorContactDto[];

  @IsArray()
  @IsInt({ each: true })
  @IsOptional()
  brandIds?: number[];

  @IsInt()
  @Min(0)
  @Max(365)
  @IsOptional()
  paymentTermDays?: number | null;

  @IsInt()
  @Min(0)
  @Max(365)
  @IsOptional()
  skontoDays?: number | null;

  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  @IsOptional()
  skontoPercent?: number | null;

  @IsString()
  @MaxLength(200)
  @IsOptional()
  addressStreet?: string | null;

  @IsString()
  @MaxLength(20)
  @IsOptional()
  addressZip?: string | null;

  @IsString()
  @MaxLength(100)
  @IsOptional()
  addressCity?: string | null;

  @IsString()
  @MaxLength(64)
  @IsOptional()
  addressCountry?: string | null;

  @IsString()
  @MaxLength(32)
  @IsOptional()
  vatId?: string | null;

  @IsString()
  @MaxLength(42)
  @IsOptional()
  iban?: string | null;

  @IsString()
  @MaxLength(16)
  @IsOptional()
  bic?: string | null;
}
