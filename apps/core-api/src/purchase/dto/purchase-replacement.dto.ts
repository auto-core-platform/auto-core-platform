import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsBoolean,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PurchaseReplacementSource } from '@prisma/client';

export const REPLACEMENT_MAX_LINES = 10;
const MAX_QUANTITY = 1_000_000;
const MAX_PRICE = 1_000_000;

const trimmed = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class ReplacedOrderLineDto {
  @ApiProperty()
  @IsUUID()
  itemId!: string;

  @ApiProperty({ description: 'Units of the ordered part that are replaced.' })
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(MAX_QUANTITY)
  quantity!: number;

  @ApiProperty({
    description:
      'Units of this line already replaced when the dialog was opened; 409 if it changed meanwhile.',
  })
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(MAX_QUANTITY)
  expectedReplaced!: number;
}

export class ReplacementPartDto {
  @ApiPropertyOptional({
    description: 'Existing article; otherwise `sku` names the new part.',
  })
  @IsOptional()
  @IsUUID()
  catalogItemId?: string;

  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  sku?: string;

  @ApiPropertyOptional({ maxLength: 200 })
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name?: string;

  @ApiProperty({ description: 'Quantity of the new part that will arrive.' })
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(MAX_QUANTITY)
  quantity!: number;

  @ApiPropertyOptional({ description: 'Purchase price from the supplier.' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(MAX_PRICE)
  unitCost?: number;

  @ApiPropertyOptional({
    description: 'List price from the supplier (new article only).',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(MAX_PRICE)
  listPrice?: number;

  @ApiPropertyOptional({
    description:
      'Sales price of a new article; required when the supplier gives no list price.',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(MAX_PRICE)
  salesPrice?: number;
}

export class CreateReplacementDto {
  @ApiProperty({
    enum: PurchaseReplacementSource,
    enumName: 'PurchaseReplacementSource',
  })
  @IsEnum(PurchaseReplacementSource)
  source!: PurchaseReplacementSource;

  @ApiProperty({ type: () => [ReplacedOrderLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(REPLACEMENT_MAX_LINES)
  @ValidateNested({ each: true })
  @Type(() => ReplacedOrderLineDto)
  oldLines!: ReplacedOrderLineDto[];

  @ApiProperty({ type: () => [ReplacementPartDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(REPLACEMENT_MAX_LINES)
  @ValidateNested({ each: true })
  @Type(() => ReplacementPartDto)
  newParts!: ReplacementPartDto[];

  @ApiPropertyOptional({
    description: '"Applies always": store the successor in the catalog.',
  })
  @IsOptional()
  @IsBoolean()
  remember?: boolean;

  @ApiPropertyOptional({
    enum: ['KEEP', 'NEW'],
    description:
      'Customer price when nothing was approved and the new part costs more.',
  })
  @IsOptional()
  @IsIn(['KEEP', 'NEW'])
  priceDecision?: 'KEEP' | 'NEW';

  @ApiPropertyOptional({
    description:
      'Opens the complaint for replaced goods that are billed but not delivered (AUT-4594).',
  })
  @IsOptional()
  @IsBoolean()
  complaintForBilledGoods?: boolean;
}

export class ReplacementPreviewQueryDto {
  @ApiPropertyOptional({ description: 'Part number the supplier named.' })
  @IsOptional()
  @Transform(trimmed)
  @IsString()
  @MaxLength(100)
  number?: string;
}

export class ReplacementArticleDto {
  @ApiProperty()
  catalogItemId!: string;

  @ApiProperty()
  sku!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ type: String })
  retailPrice!: string;
}

export class ReplacementCustomerPriceDto {
  @ApiProperty({ enum: ['workshop', 'counter'] })
  kind!: 'workshop' | 'counter';

  @ApiProperty()
  documentNumber!: string;

  @ApiProperty({ type: String })
  unitPrice!: string;

  @ApiProperty({
    description: 'The customer approved an estimate or an offer: price stays.',
  })
  approved!: boolean;
}

export class ReplacementPreviewDto {
  @ApiProperty({ description: 'Units of the line still open for replacement.' })
  openQuantity!: number;

  @ApiProperty()
  replacedQuantity!: number;

  @ApiProperty({ type: () => ReplacementArticleDto, nullable: true })
  successor!: ReplacementArticleDto | null;

  @ApiProperty({
    type: () => ReplacementArticleDto,
    nullable: true,
    description: 'Article with the typed number.',
  })
  match!: ReplacementArticleDto | null;

  @ApiProperty({ type: () => ReplacementCustomerPriceDto, nullable: true })
  customer!: ReplacementCustomerPriceDto | null;
}
