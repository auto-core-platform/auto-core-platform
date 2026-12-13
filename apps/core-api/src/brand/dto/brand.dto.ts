import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsUrl,
  ValidateIf,
  IsBoolean,
  IsInt,
  MaxLength,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

const trimString = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class CreateBrandDto {
  @ApiProperty({ maxLength: 120 })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @ApiProperty()
  @IsBoolean()
  isVehicleMake!: boolean;

  @ApiProperty()
  @IsBoolean()
  isPartManufacturer!: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @ValidateIf(
    (o: { logoUrl?: string | null }) =>
      o.logoUrl !== '' && o.logoUrl !== null && o.logoUrl !== undefined,
  )
  @IsUrl()
  logoUrl?: string;
}

export class UpdateBrandDto {
  @ApiPropertyOptional({ maxLength: 120 })
  @ValidateIf((_, value: unknown) => value !== undefined)
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isVehicleMake?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isPartManufacturer?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @ValidateIf(
    (o: { logoUrl?: string | null }) =>
      o.logoUrl !== '' && o.logoUrl !== null && o.logoUrl !== undefined,
  )
  @IsUrl()
  logoUrl?: string;
}

export class MergeBrandDto {
  @ApiProperty({
    description: 'Brand that receives all links and the old name as alias',
  })
  @IsInt()
  targetBrandId!: number;
}
