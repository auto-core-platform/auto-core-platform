import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { InventoryCountScope } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsISO8601,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  COUNT_POSTING_DAYS,
  type CountPostingDay,
} from '../inventory-count-posting-date.js';
import { MAX_STOCK_QUANTITY_PER_BOOKING } from '../../inventory/stock-quantity-limit.js';

export class CreateInventoryCountDto {
  @ApiProperty({ enum: InventoryCountScope })
  @IsEnum(InventoryCountScope)
  scope!: InventoryCountScope;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({
    description: 'Root location of a WAREHOUSE / LOCATION_SUBTREE scope.',
  })
  @IsOptional()
  @IsUUID()
  rootLocationId?: string;

  @ApiPropertyOptional({
    type: [String],
    description: 'Catalog items of an ITEM_LIST scope.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  itemIds?: string[];

  @ApiProperty({
    example: '2027-01-31',
    description:
      'Stocktake date (YYYY-MM-DD); posting can book on it, see postingDay. Between today minus one year and today plus three months (Europe/Vienna), else 400 INVENTORY_COUNT_EFFECTIVE_DATE_OUT_OF_RANGE.',
  })
  @IsISO8601({ strict: true })
  effectiveDate!: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  blindCount?: boolean;
}

export class AddInventoryCountLineDto {
  @ApiProperty()
  @IsUUID()
  catalogItemId!: string;

  @ApiProperty()
  @IsUUID()
  locationId!: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  addedOnScanner?: boolean;

  @ApiPropertyOptional({
    default: false,
    description: 'Line was added in the web app (marked as a later addition).',
  })
  @IsOptional()
  @IsBoolean()
  addedOnWeb?: boolean;
}

export class AddInventoryCountLinesDto {
  @ApiProperty({ type: [AddInventoryCountLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => AddInventoryCountLineDto)
  lines!: AddInventoryCountLineDto[];
}

export class WriteInventoryCountEntryDto {
  @ApiProperty({
    example: 8,
    minimum: 0,
    maximum: MAX_STOCK_QUANTITY_PER_BOOKING,
  })
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  quantity!: number;

  @ApiPropertyOptional({
    description: 'autoscan InstallationId for scanner entries.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  installationId?: string;

  @ApiPropertyOptional({
    description:
      'Optional count timestamp (ISO 8601). Defaults to now; must lie between openedAt and now.',
  })
  @IsOptional()
  @IsISO8601({ strict: true })
  countedAt?: string;

  @ApiPropertyOptional({
    description:
      'Client id of this entry. Sending it again writes no second entry.',
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  clientEntryId?: string;

  @ApiPropertyOptional({
    description:
      'True when the entry waited on the device. It is refused if the line has a newer count or recount request.',
  })
  @IsOptional()
  @IsBoolean()
  queued?: boolean;
}

export class RequestInventoryRecountDto {
  @ApiProperty({ type: [String], description: 'Count lines to count again.' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @IsUUID(undefined, { each: true })
  lineIds!: string[];
}

export class PostInventoryCountDto {
  @ApiPropertyOptional({
    type: [String],
    description:
      'Lines whose shortage would fall below reserved: they are not booked but go into a new count. Without them posting is refused.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10_000)
  @IsUUID(undefined, { each: true })
  recountLineIds?: string[];

  @ApiPropertyOptional({
    enum: COUNT_POSTING_DAYS,
    default: 'TODAY',
    description:
      'Day the differences are booked on: the count date (today if it lies ahead) or today. A day in a locked period answers 422 FISCAL_PERIOD_LOCKED.',
  })
  @IsOptional()
  @IsIn(COUNT_POSTING_DAYS)
  postingDay?: CountPostingDay;
}

export class CancelInventoryCountDto {
  @ApiProperty({
    maxLength: 500,
    description:
      'Why the count is cancelled; kept on the count and in the audit trail.',
  })
  @IsString()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class CompleteInventoryCountDto {
  @ApiPropertyOptional({
    default: false,
    description:
      'Decide that lines nobody counted are recorded as 0; without it, completing a count with uncounted lines is refused.',
  })
  @IsOptional()
  @IsBoolean()
  uncountedAsZero?: boolean;
}
