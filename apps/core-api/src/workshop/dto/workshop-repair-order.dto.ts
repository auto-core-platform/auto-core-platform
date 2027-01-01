import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  RepairOrderRequirement,
  WorkshopRepairOrderChannel,
  WorkshopRepairOrderPriceMode,
  WorkshopRepairOrderStatus,
} from '@prisma/client';
import { Transform, type TransformFnParams } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const LOCALES = ['de', 'en'] as const;
const SIGN_CHANNELS = [
  WorkshopRepairOrderChannel.CHECK_IN,
  WorkshopRepairOrderChannel.TABLET,
] as const;
const MAX_CENTS = 100_000_000;
const MAX_NAME = 200;
const MAX_REASON = 500;
const MAX_TERMS = 20_000;
/** A 2048x1024 PNG of at most 1 MB as a data URL. */
const MAX_SIGNATURE_CHARS = 1_500_000;

const trim = ({ value }: TransformFnParams): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class PrintRepairOrderDto {
  @ApiProperty({ enum: LOCALES })
  @IsIn(LOCALES)
  locale!: 'de' | 'en';

  @ApiProperty({ enum: WorkshopRepairOrderPriceMode })
  @IsIn(Object.values(WorkshopRepairOrderPriceMode))
  priceMode!: WorkshopRepairOrderPriceMode;

  @ApiPropertyOptional({
    type: Number,
    description: 'Required for UPPER_LIMIT; ignored otherwise.',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_CENTS)
  upperLimitCents?: number;

  @ApiPropertyOptional({ type: String, format: 'date' })
  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  wishedDate?: string;
}

export class SignRepairOrderDto extends PrintRepairOrderDto {
  @ApiProperty({ description: 'PNG data URL of the drawn signature.' })
  @IsString()
  @MaxLength(MAX_SIGNATURE_CHARS)
  signature!: string;

  @ApiProperty({ maxLength: MAX_NAME })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_NAME)
  signedByName!: string;

  @ApiProperty({
    description: '`draft.contentSha256` of what the customer was shown.',
  })
  @Matches(/^[0-9a-f]{64}$/)
  contentSha256!: string;

  @ApiProperty({ enum: SIGN_CHANNELS })
  @IsIn(SIGN_CHANNELS)
  channel!: 'CHECK_IN' | 'TABLET';
}

export class RepairOrderScanDto {
  @ApiProperty({ maxLength: MAX_NAME })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_NAME)
  signedByName!: string;
}

export class RepairOrderWaiverDto {
  @ApiProperty({ maxLength: MAX_REASON })
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_REASON)
  reason!: string;
}

export class ApproveRepairOrderTermsDto {
  @ApiProperty({ maxLength: MAX_TERMS })
  @IsString()
  @MaxLength(MAX_TERMS)
  bodyDe!: string;

  @ApiProperty({ maxLength: MAX_TERMS })
  @IsString()
  @MaxLength(MAX_TERMS)
  bodyEn!: string;
}

export class RepairOrderTermsVersionDto {
  @ApiProperty()
  version!: number;

  @ApiProperty()
  bodyDe!: string;

  @ApiProperty()
  bodyEn!: string;

  @ApiProperty()
  approvedAt!: Date;
}

export class RepairOrderTermsResponseDto {
  @ApiProperty({ type: () => RepairOrderTermsVersionDto, nullable: true })
  current!: RepairOrderTermsVersionDto | null;
}

export class RepairOrderIdResponseDto {
  @ApiProperty()
  id!: string;
}

export class RepairOrderPartyDto {
  @ApiProperty()
  name!: string;

  @ApiProperty({ type: String, nullable: true })
  address_street!: string | null;

  @ApiProperty({ type: String, nullable: true })
  address_zip!: string | null;

  @ApiProperty({ type: String, nullable: true })
  address_city!: string | null;

  @ApiProperty({ type: String, nullable: true })
  phone!: string | null;

  @ApiProperty({ type: String, nullable: true })
  email!: string | null;

  @ApiProperty({ type: String, enum: LOCALES, nullable: true })
  preferred_language!: 'de' | 'en' | null;
}

export class RepairOrderVehicleDto {
  @ApiProperty()
  make!: string;

  @ApiProperty()
  model!: string;

  @ApiProperty({ type: String, nullable: true })
  plate!: string | null;

  @ApiProperty({ type: String, nullable: true })
  vin!: string | null;

  @ApiProperty({ type: Number, nullable: true })
  mileage!: number | null;
}

export class RepairOrderTaskDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  title!: string;
}

export class RepairOrderDraftTermsDto {
  @ApiProperty()
  version!: number;

  @ApiProperty()
  de!: string;

  @ApiProperty()
  en!: string;
}

export class RepairOrderDraftDto {
  @ApiProperty()
  contentSha256!: string;

  @ApiProperty({ type: () => RepairOrderPartyDto, nullable: true })
  customer!: RepairOrderPartyDto | null;

  @ApiProperty({ type: () => RepairOrderPartyDto, nullable: true })
  payer!: RepairOrderPartyDto | null;

  @ApiProperty({ type: () => RepairOrderVehicleDto })
  vehicle!: RepairOrderVehicleDto;

  @ApiProperty({ type: String, nullable: true })
  reportedIssue!: string | null;

  @ApiProperty({ type: () => [RepairOrderTaskDto] })
  tasks!: RepairOrderTaskDto[];

  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Null when no lines are entered.',
  })
  linesTotalGrossCents!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  approvalLimitCents!: number | null;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  wishedDateDefault!: string | null;

  @ApiProperty({ type: () => RepairOrderDraftTermsDto, nullable: true })
  terms!: RepairOrderDraftTermsDto | null;
}

export class RepairOrderDocumentDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: WorkshopRepairOrderStatus })
  status!: WorkshopRepairOrderStatus;

  @ApiProperty({ enum: WorkshopRepairOrderChannel })
  channel!: WorkshopRepairOrderChannel;

  @ApiProperty({ type: String, nullable: true })
  signedByName!: string | null;

  @ApiProperty({ type: Date, nullable: true })
  signedAt!: Date | null;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty({ enum: WorkshopRepairOrderPriceMode })
  priceMode!: WorkshopRepairOrderPriceMode;

  @ApiProperty({ type: Number, nullable: true })
  upperLimitCents!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  termsVersion!: number | null;

  @ApiProperty()
  hasScan!: boolean;
}

export class RepairOrderWaiverStateDto {
  @ApiProperty({ type: String, nullable: true })
  reason!: string | null;

  @ApiProperty()
  at!: Date;

  @ApiProperty({ type: String, nullable: true })
  byName!: string | null;
}

export class RepairOrderStateDto {
  @ApiProperty({ enum: RepairOrderRequirement })
  requirement!: RepairOrderRequirement;

  @ApiProperty()
  isInternal!: boolean;

  @ApiProperty({ description: 'Ask the customer to sign now.' })
  needed!: boolean;

  @ApiProperty({
    description:
      'Work cannot start until it is signed or a reason is recorded.',
  })
  blocksWorkStart!: boolean;

  @ApiProperty()
  signed!: boolean;

  @ApiProperty()
  approvedEstimate!: boolean;

  @ApiProperty({ type: () => RepairOrderWaiverStateDto, nullable: true })
  waiver!: RepairOrderWaiverStateDto | null;

  @ApiProperty({ type: () => [RepairOrderDocumentDto] })
  documents!: RepairOrderDocumentDto[];

  @ApiProperty({
    type: [String],
    description: 'Tasks that no signed repair order contains.',
  })
  unsignedTaskIds!: string[];

  @ApiProperty({
    type: () => RepairOrderDraftDto,
    nullable: true,
    description: 'Null without the right to read customer data.',
  })
  draft!: RepairOrderDraftDto | null;
}
