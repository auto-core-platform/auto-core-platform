import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  SupplierReturnReason,
  SupplierReturnSource,
  SupplierReturnStatus,
} from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

const MAX_QUANTITY = 9_999_999;
const MAX_AMOUNT = 99_999_999;
const MAX_LINES = 200;
const DEADLINE_STATES = ['NONE', 'OK', 'SOON', 'OVERDUE'] as const;
export const RETURN_SEND_CHANNELS = [
  'EMAIL',
  'FILE',
  'PORTAL',
  'MANUAL',
] as const;
export type ReturnSendChannel = (typeof RETURN_SEND_CHANNELS)[number];

export class SupplierReturnLineInputDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  catalogItemId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  partNumber?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string;

  @ApiPropertyOptional({ enum: SupplierReturnReason })
  @IsOptional()
  @IsEnum(SupplierReturnReason)
  reason?: SupplierReturnReason;

  @ApiProperty()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(MAX_QUANTITY)
  quantity!: number;
}

export class CreateSupplierReturnDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  vendorId!: string;

  @ApiProperty({
    enum: [SupplierReturnSource.STOCK, SupplierReturnSource.AFTER_INSTALLATION],
  })
  @IsIn([SupplierReturnSource.STOCK, SupplierReturnSource.AFTER_INSTALLATION])
  source!: SupplierReturnSource;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  workshopOrderNumber?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  @ApiProperty({ type: () => [SupplierReturnLineInputDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_LINES)
  @ValidateNested({ each: true })
  @Type(() => SupplierReturnLineInputDto)
  lines!: SupplierReturnLineInputDto[];
}

export class ApprovedLineDto {
  @ApiProperty()
  @IsUUID()
  lineId!: string;

  @ApiProperty()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(MAX_QUANTITY)
  approvedQuantity!: number;
}

export class ApproveSupplierReturnDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  approvalNumber?: string;

  @ApiProperty({ type: () => [ApprovedLineDto] })
  @IsArray()
  @ArrayMaxSize(MAX_LINES)
  @ValidateNested({ each: true })
  @Type(() => ApprovedLineDto)
  lines!: ApprovedLineDto[];
}

export class ResolveSupplierReturnDto {
  @ApiProperty()
  @IsUUID()
  lineId!: string;

  @ApiProperty()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(MAX_QUANTITY)
  quantity!: number;

  @ApiProperty({
    enum: ['HELD', 'SHIPPED'],
    description: 'HELD: still here. SHIPPED: refused by the supplier and back.',
  })
  @IsIn(['HELD', 'SHIPPED'])
  pool!: 'HELD' | 'SHIPPED';

  @ApiProperty({ enum: ['RESTOCK', 'SCRAP'] })
  @IsIn(['RESTOCK', 'SCRAP'])
  disposition!: 'RESTOCK' | 'SCRAP';

  @ApiProperty()
  @IsString()
  @MaxLength(500)
  reason!: string;
}

export class CreditedLineDto {
  @ApiProperty()
  @IsUUID()
  lineId!: string;

  @ApiProperty({ description: 'Net amount on the credit note for this line.' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(MAX_AMOUNT)
  amount!: number;

  @ApiPropertyOptional({ description: 'Default: all units still waiting.' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(MAX_QUANTITY)
  quantity?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  differenceReason?: string;
}

export class CreditSupplierReturnDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  creditNoteId!: string;

  @ApiProperty({ type: () => [CreditedLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_LINES)
  @ValidateNested({ each: true })
  @Type(() => CreditedLineDto)
  lines!: CreditedLineDto[];
}

export class CloseSupplierReturnLineDto {
  @ApiProperty()
  @IsString()
  @MaxLength(500)
  reason!: string;
}

export class SendSupplierReturnDto {
  @ApiProperty({ enum: RETURN_SEND_CHANNELS })
  @IsIn(RETURN_SEND_CHANNELS)
  via!: ReturnSendChannel;

  @ApiPropertyOptional()
  @IsOptional()
  @IsEmail()
  recipient?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  portalReference?: string;

  @ApiPropertyOptional({ enum: ['de', 'en'] })
  @IsOptional()
  @IsIn(['de', 'en'])
  language?: 'de' | 'en';
}

export class SaveSupplierReturnRuleDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  vendorId!: string;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'Empty: the default of the supplier.',
  })
  @IsOptional()
  @IsInt()
  @Max(2_147_483_647)
  brandId?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(3650)
  returnDays?: number | null;

  @ApiProperty()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  deductionPercent!: number;
}

export class SupplierReturnRuleDto {
  @ApiProperty() id!: string;
  @ApiProperty({ type: Number, nullable: true }) brandId!: number | null;
  @ApiProperty({ type: String, nullable: true }) brandName!: string | null;
  @ApiProperty({ type: Number, nullable: true }) returnDays!: number | null;
  @ApiProperty() deductionPercent!: number;
}

export class SupplierReturnCreditRowDto {
  @ApiProperty() creditNumber!: string;
  @ApiProperty() quantity!: number;
  @ApiProperty() expectedAmount!: number;
  @ApiProperty() creditedAmount!: number;
  @ApiProperty({ type: String, nullable: true })
  differenceReason!: string | null;
}

export class SupplierReturnLineDto {
  @ApiProperty() id!: string;
  @ApiProperty({ type: String, nullable: true }) partNumber!: string | null;
  @ApiProperty() description!: string;
  @ApiProperty({ enum: SupplierReturnReason }) reason!: SupplierReturnReason;
  @ApiProperty() quantity!: number;
  @ApiProperty({ type: Number, nullable: true })
  approvedQuantity!: number | null;
  @ApiProperty() shippedQuantity!: number;
  @ApiProperty() heldQuantity!: number;
  @ApiProperty() openShippedQuantity!: number;
  @ApiProperty() restockedQuantity!: number;
  @ApiProperty() scrappedQuantity!: number;
  @ApiProperty({
    description: 'A catalog part: taking it back can book it into stock.',
  })
  restockable!: boolean;
  @ApiProperty({ type: Number, nullable: true }) unitCost!: number | null;
  @ApiProperty() deductionPercent!: number;
  @ApiProperty({ type: Number, nullable: true })
  expectedAmount!: number | null;
  @ApiProperty() settled!: boolean;
  @ApiProperty({ type: String, nullable: true }) refusalReason!: string | null;
  @ApiProperty({ type: String, nullable: true }) closedReason!: string | null;
  @ApiProperty({ type: () => [SupplierReturnCreditRowDto] })
  credits!: SupplierReturnCreditRowDto[];
}

export class SupplierReturnDto {
  @ApiProperty() id!: string;
  @ApiProperty() returnNumber!: string;
  @ApiProperty({ enum: SupplierReturnStatus }) status!: SupplierReturnStatus;
  @ApiProperty({ enum: SupplierReturnSource }) source!: SupplierReturnSource;
  @ApiProperty() vendorId!: string;
  @ApiProperty() vendorName!: string;
  @ApiProperty({ type: String, nullable: true }) vendorEmail!: string | null;
  @ApiProperty({ type: String, nullable: true })
  purchaseOrderId!: string | null;
  @ApiProperty({ type: String, nullable: true }) approvalNumber!: string | null;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty({ type: String, nullable: true }) sentAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) sentVia!: string | null;
  @ApiProperty({ type: String, nullable: true })
  portalReference!: string | null;
  @ApiProperty({ type: String, nullable: true })
  returnDeadline!: string | null;
  @ApiProperty({ enum: DEADLINE_STATES })
  deadlineState!: (typeof DEADLINE_STATES)[number];
  @ApiProperty() createdAt!: string;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Net credit expected; null while a price is unknown.',
  })
  expectedAmount!: number | null;
  @ApiProperty() creditedAmount!: number;
  @ApiProperty({ type: () => [SupplierReturnLineDto] })
  lines!: SupplierReturnLineDto[];
}

export class SupplierReturnChannelDto {
  @ApiProperty({
    enum: ['EMAIL', 'FILE', 'PORTAL'],
    description: 'The way this brand is ordered; the return goes the same way.',
  })
  method!: 'EMAIL' | 'FILE' | 'PORTAL';
  @ApiProperty({ type: String, nullable: true }) portalUrl!: string | null;
}

export class SupplierReturnPageMetaDto {
  @ApiProperty() page!: number;
  @ApiProperty() hasMore!: boolean;
}

export class SupplierReturnListDto {
  @ApiProperty({ type: () => [SupplierReturnDto] })
  data!: SupplierReturnDto[];
  @ApiProperty({ type: () => SupplierReturnPageMetaDto })
  meta!: SupplierReturnPageMetaDto;
}
