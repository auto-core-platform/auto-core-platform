import { DiscountType, PriceSource } from '@prisma/client';
import {
  IsString,
  IsNotEmpty,
  IsArray,
  IsNumber,
  ValidateNested,
  IsOptional,
  IsUUID,
  Matches,
  MaxLength,
  IsEnum,
  Min,
  Max,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/** What the DECIMAL(10,2) discount column holds; the line itself bounds it further. */
const MAX_DISCOUNT_VALUE = 99_999_999.99;
const SUPPLY_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export class CreateInvoiceItemDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'AUT-4908: id of the stored draft line. Lines linked to a part (core charge, deposit) are kept by the server and ignored when sent with their id.',
  })
  @IsUUID()
  @IsOptional()
  id?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsUUID()
  @IsOptional()
  catalogItemId?: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  description!: string;

  @ApiProperty()
  @IsNumber({ maxDecimalPlaces: 3 })
  @IsNotEmpty()
  quantity!: number;

  @ApiProperty()
  @IsNumber()
  @IsNotEmpty()
  unitPrice!: number;

  @ApiProperty()
  @IsNumber()
  @IsNotEmpty()
  taxRate!: number;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsUUID()
  @IsOptional()
  workshopTaskLineItemId?: string;

  @ApiPropertyOptional({
    enum: PriceSource,
    enumName: 'PriceSource',
    description:
      'Where the price of a new part line came from. Missing or MANUAL keeps it; anything else is priced by the server.',
  })
  @IsEnum(PriceSource)
  @IsOptional()
  priceSource?: PriceSource;

  @ApiPropertyOptional({
    enum: DiscountType,
    enumName: 'DiscountType',
    nullable: true,
    description:
      'Line discount as shown to the user; null means none. Omitted keeps the stored one.',
  })
  @IsEnum(DiscountType)
  @IsOptional()
  lineDiscountType?: DiscountType | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(MAX_DISCOUNT_VALUE)
  @IsOptional()
  lineDiscountValue?: number | null;
}

export class CreateInvoiceDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  @IsNotEmpty()
  customerId!: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsUUID()
  @IsOptional()
  vehicleId?: string;

  @ApiPropertyOptional({
    maxLength: 500,
    description:
      'Customer-visible remark printed on the invoice PDF (plain text). Never copied from order notes.',
  })
  @IsString()
  @MaxLength(500)
  @IsOptional()
  notes?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  internalNotes?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '2026-11-30',
    description:
      'Supply (service) date or start of the supply period, YYYY-MM-DD. null clears it.',
  })
  @IsOptional()
  @Matches(SUPPLY_DATE_PATTERN)
  supplyDateFrom?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '2026-11-30',
    description:
      'End of the supply period, YYYY-MM-DD. null or omitted means a single supply date.',
  })
  @IsOptional()
  @Matches(SUPPLY_DATE_PATTERN)
  supplyDateTo?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '2026-12-31',
    description:
      'Due date, YYYY-MM-DD, must not be before the invoice date. null resets to the payment-terms default.',
  })
  @IsOptional()
  @Matches(SUPPLY_DATE_PATTERN)
  dueDate?: string | null;

  @ApiProperty({ type: [CreateInvoiceItemDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateInvoiceItemDto)
  items!: CreateInvoiceItemDto[];
}
