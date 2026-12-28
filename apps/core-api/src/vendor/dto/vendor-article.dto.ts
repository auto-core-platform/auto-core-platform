import { ApiPropertyOptional, ApiProperty } from '@nestjs/swagger';
import {
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const VENDOR_ARTICLE_NO_MAX_LENGTH = 64;
/** The column is Decimal(12, 4). */
const LAST_COST_MAX = 99_999_999.9999;

export class VendorArticleQueryDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Only links of this part.',
  })
  @IsOptional()
  @IsUUID()
  catalogItemId?: string;
}

export class UpdateVendorArticleDto {
  @ApiPropertyOptional({ maxLength: VENDOR_ARTICLE_NO_MAX_LENGTH })
  @IsOptional()
  @IsString()
  @MaxLength(VENDOR_ARTICLE_NO_MAX_LENGTH)
  vendorArticleNo?: string;

  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  @Max(LAST_COST_MAX)
  lastCost?: number | null;
}

export class CreateVendorArticleDto extends UpdateVendorArticleDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  catalogItemId!: string;
}
