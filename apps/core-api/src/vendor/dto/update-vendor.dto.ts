import {
  IsString,
  IsNotEmpty,
  IsEmail,
  IsArray,
  IsInt,
  IsOptional,
  IsNumber,
  Max,
  Min,
  MaxLength,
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
}
