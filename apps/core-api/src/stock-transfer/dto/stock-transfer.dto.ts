import { StockTransferReturnReason } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsInt,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { STOCK_TRANSFER_MAX_QTY } from '../stock-transfer-quantity.js';

export class CreateStockTransferLineDto {
  @ApiProperty()
  @IsUUID()
  catalogItemId!: string;

  @ApiProperty({ example: 5 })
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  requestedQty!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  sourceLocationId?: string;
}

export class CreateStockTransferDto {
  @ApiProperty()
  @IsUUID()
  fromSiteId!: string;

  @ApiProperty()
  @IsUUID()
  toSiteId!: string;

  @ApiProperty({ type: [CreateStockTransferLineDto], minItems: 1 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ArrayUnique((line: CreateStockTransferLineDto) => line.catalogItemId, {
    message: 'lines must not contain the same catalogItemId more than once',
  })
  @ValidateNested({ each: true })
  @Type(() => CreateStockTransferLineDto)
  lines!: CreateStockTransferLineDto[];

  @ApiPropertyOptional({
    maxLength: 500,
    description: 'Why the part is requested.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  @ApiPropertyOptional({
    example: '2030-01-15',
    description:
      'Date the parts are needed by (YYYY-MM-DD). Must not be before today in the receiving site time zone.',
  })
  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  neededBy?: string;

  @ApiPropertyOptional({
    description: 'Workshop order of the same tenant the parts are for.',
  })
  @IsOptional()
  @IsUUID()
  workshopOrderId?: string;
}

export class UpdateStockTransferLineDto {
  @ApiProperty()
  @IsUUID()
  catalogItemId!: string;

  @ApiProperty({ example: 5 })
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(STOCK_TRANSFER_MAX_QTY)
  requestedQty!: number;
}

export class UpdateStockTransferDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  expectedVersion!: number;

  @ApiProperty({
    type: [UpdateStockTransferLineDto],
    minItems: 1,
    description:
      'All positions of the request. A part that stays keeps its source bin.',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ArrayUnique((line: UpdateStockTransferLineDto) => line.catalogItemId, {
    message: 'lines must not contain the same catalogItemId more than once',
  })
  @ValidateNested({ each: true })
  @Type(() => UpdateStockTransferLineDto)
  lines!: UpdateStockTransferLineDto[];

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 500,
    description: 'Omitted keeps the note; null removes it.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '2030-01-15',
    description:
      'Omitted keeps the date; null removes it. A changed date must not be before today.',
  })
  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  neededBy?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Omitted keeps the workshop order; null removes it.',
  })
  @IsOptional()
  @IsUUID()
  workshopOrderId?: string | null;
}

export class ApproveStockTransferLineDto {
  @ApiProperty()
  @IsUUID()
  id!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  approvedQty?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  sourceLocationId?: string;
}

export class ApproveStockTransferDto {
  @ApiProperty({ type: Number })
  @IsInt()
  @Min(1)
  expectedVersion!: number;

  @ApiPropertyOptional({ type: [ApproveStockTransferLineDto] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ArrayUnique((line: ApproveStockTransferLineDto) => line.id)
  @ValidateNested({ each: true })
  @Type(() => ApproveStockTransferLineDto)
  lines?: ApproveStockTransferLineDto[];
}

export class RejectStockTransferDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  expectedVersion!: number;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class CancelStockTransferDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  expectedVersion!: number;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class ShipStockTransferSourceDto {
  @ApiProperty()
  @IsUUID()
  locationId!: string;

  @ApiProperty({ example: 3 })
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(STOCK_TRANSFER_MAX_QTY)
  quantity!: number;
}

export enum ShipRemainder {
  LATER = 'LATER',
  DROP = 'DROP',
}

export class ShipStockTransferLineDto {
  @ApiProperty()
  @IsUUID()
  id!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  sourceLocationId?: string;

  @ApiPropertyOptional({
    type: [ShipStockTransferSourceDto],
    description:
      'Split over several source bins; the quantities add up to the approved quantity. Not together with sourceLocationId.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ShipStockTransferSourceDto)
  sources?: ShipStockTransferSourceDto[];

  @ApiPropertyOptional({
    description:
      'Quantity to ship now, 0 up to the approved quantity (default). 0 takes no source bin.',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(STOCK_TRANSFER_MAX_QTY)
  quantity?: number;

  @ApiPropertyOptional({
    enum: ShipRemainder,
    description:
      'What happens with the quantity not shipped now: LATER (default) opens an approved follow-up transfer, DROP strikes it.',
  })
  @IsOptional()
  @IsEnum(ShipRemainder)
  remainder?: ShipRemainder;
}

export class ShipStockTransferDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  expectedVersion!: number;

  @ApiProperty({ type: [ShipStockTransferLineDto], minItems: 1 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ArrayUnique((line: ShipStockTransferLineDto) => line.id)
  @ValidateNested({ each: true })
  @Type(() => ShipStockTransferLineDto)
  lines!: ShipStockTransferLineDto[];
}

export class ReceiveStockTransferLineDto {
  @ApiProperty()
  @IsUUID()
  id!: string;

  @ApiProperty()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  receiveQty!: number;

  @ApiProperty()
  @IsUUID()
  destLocationId!: string;
}

export class ReceiveStockTransferDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  expectedVersion!: number;

  @ApiProperty()
  @IsString()
  @MaxLength(128)
  idempotencyKey!: string;

  @ApiProperty({ type: [ReceiveStockTransferLineDto], minItems: 1 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ArrayUnique((line: ReceiveStockTransferLineDto) => line.id)
  @ValidateNested({ each: true })
  @Type(() => ReceiveStockTransferLineDto)
  lines!: ReceiveStockTransferLineDto[];
}

export class ReturnStockTransferLineDto {
  @ApiProperty()
  @IsUUID()
  id!: string;

  @ApiProperty()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  returnQty!: number;

  @ApiPropertyOptional({
    maxLength: 200,
    description:
      'WRONG_DELIVERY: part number or free text of the part found instead',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  wrongItemNote?: string;
}

export class ReturnStockTransferDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  expectedVersion!: number;

  @ApiProperty()
  @IsString()
  @MaxLength(128)
  idempotencyKey!: string;

  @ApiProperty({ enum: StockTransferReturnReason })
  @IsEnum(StockTransferReturnReason)
  reason!: StockTransferReturnReason;

  @ApiProperty({ type: [ReturnStockTransferLineDto], minItems: 1 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ArrayUnique((line: ReturnStockTransferLineDto) => line.id)
  @ValidateNested({ each: true })
  @Type(() => ReturnStockTransferLineDto)
  lines!: ReturnStockTransferLineDto[];
}

export enum ReturnDisposition {
  RESTOCK = 'RESTOCK',
  BLOCKED = 'BLOCKED',
}

export class AcceptReturnStockTransferLineDto {
  @ApiProperty()
  @IsUUID()
  id!: string;

  @ApiProperty()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(9999999.999)
  acceptQty!: number;

  @ApiProperty({ enum: ReturnDisposition })
  @IsEnum(ReturnDisposition)
  disposition!: ReturnDisposition;

  @ApiPropertyOptional({
    description: 'Bin on the source site; required for RESTOCK',
  })
  @IsOptional()
  @IsUUID()
  locationId?: string;
}

export class AcceptReturnStockTransferDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  @Max(2147483647)
  expectedVersion!: number;

  @ApiProperty()
  @IsString()
  @MaxLength(128)
  idempotencyKey!: string;

  @ApiProperty({ type: [AcceptReturnStockTransferLineDto], minItems: 1 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ArrayUnique((line: AcceptReturnStockTransferLineDto) => line.id)
  @ValidateNested({ each: true })
  @Type(() => AcceptReturnStockTransferLineDto)
  lines!: AcceptReturnStockTransferLineDto[];
}

export class ClarificationStockTransferLineDto {
  @ApiProperty()
  @IsUUID()
  id!: string;

  @ApiProperty()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(STOCK_TRANSFER_MAX_QTY)
  qty!: number;
}

/** AUT-3542: resolves "not arrived" quantities as found (back on the source bin). */
export class FoundStockTransferDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  expectedVersion!: number;

  @ApiProperty()
  @IsString()
  @MaxLength(128)
  idempotencyKey!: string;

  @ApiProperty({ type: [ClarificationStockTransferLineDto], minItems: 1 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ArrayUnique((line: ClarificationStockTransferLineDto) => line.id)
  @ValidateNested({ each: true })
  @Type(() => ClarificationStockTransferLineDto)
  lines!: ClarificationStockTransferLineDto[];
}

/** AUT-3542: writes "not arrived" quantities off as lost. */
export class WriteOffStockTransferDto extends FoundStockTransferDto {
  @ApiProperty({ maxLength: 500 })
  @IsString()
  @Matches(/\S/)
  @MaxLength(500)
  note!: string;
}

export class StockTransferOpenStepsQueryDto {
  @ApiProperty()
  @IsUUID()
  siteId!: string;
}
