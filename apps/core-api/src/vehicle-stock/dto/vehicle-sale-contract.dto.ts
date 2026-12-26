import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

const TEXT_OPTIONS = { type: String, nullable: true } as const;

/** AUT-3587: the facts the Kaufvertrag prints beyond price, dates and warranty (DRAFT only). */
export class VehicleSaleContractDto {
  @ApiPropertyOptional({ ...TEXT_OPTIONS, maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  known_defects?: string | null;

  @ApiPropertyOptional({ ...TEXT_OPTIONS, maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  shortening_reason?: string | null;

  @ApiPropertyOptional({ description: 'Only for a business buyer.' })
  @IsOptional()
  @IsBoolean()
  warranty_excluded?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  eu_warranty_notice_shown?: boolean;

  @ApiPropertyOptional({
    type: 'integer',
    nullable: true,
    minimum: 0,
    maximum: 99,
  })
  @IsOptional()
  @ValidateIf((_, value) => value != null)
  @IsInt()
  @Min(0)
  @Max(99)
  previous_owner_count?: number | null;

  @ApiPropertyOptional({ ...TEXT_OPTIONS, maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  handover_items?: string | null;

  @ApiPropertyOptional({ ...TEXT_OPTIONS, maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  payment_method_note?: string | null;

  @ApiPropertyOptional({ ...TEXT_OPTIONS, maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  payment_terms_note?: string | null;

  @ApiPropertyOptional({ ...TEXT_OPTIONS, maxLength: 2000 })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  oral_promises?: string | null;
}
