import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ORDER_CHARSETS,
  ORDER_DATE_FORMATS,
  ORDER_DELIMITERS,
  ORDER_FIELDS,
  ORDER_FILE_TYPES,
  ORDER_LINE_ENDS,
  ORDER_PADS,
  type OrderField,
  type OrderFileColumn,
  type OrderFileSpec,
} from '../order-file/order-file.format.js';
import { TrimText } from '../../common/validation/trimmed-text.js';

const METHODS = ['EMAIL', 'FILE', 'PORTAL'] as const;

export class OrderFileColumnDto implements OrderFileColumn {
  @ApiProperty({ enum: ORDER_FIELDS })
  @IsIn(ORDER_FIELDS)
  field!: OrderField;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  text?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(60)
  header?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(500)
  length?: number;

  @ApiPropertyOptional({ enum: ORDER_PADS })
  @IsOptional()
  @IsIn(ORDER_PADS)
  pad?: OrderFileColumn['pad'];

  @ApiPropertyOptional({ description: 'One character, not = + - @.' })
  @IsOptional()
  @Matches(/^[^=+\-@\t\r\n]?$/)
  padChar?: string;

  @ApiPropertyOptional({ enum: ['.', ','] })
  @IsOptional()
  @IsIn(['.', ','])
  decimalSeparator?: '.' | ',';

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  stripSeparators?: boolean;

  @ApiPropertyOptional({ enum: ORDER_DATE_FORMATS })
  @IsOptional()
  @IsIn(ORDER_DATE_FORMATS)
  dateFormat?: OrderFileColumn['dateFormat'];
}

export class OrderFileSpecDto implements OrderFileSpec {
  @ApiProperty({ enum: ORDER_FILE_TYPES })
  @IsIn(ORDER_FILE_TYPES)
  fileType!: OrderFileSpec['fileType'];

  @ApiProperty({ enum: ORDER_DELIMITERS })
  @IsIn(ORDER_DELIMITERS)
  delimiter!: OrderFileSpec['delimiter'];

  @ApiProperty({ enum: ORDER_CHARSETS })
  @IsIn(ORDER_CHARSETS)
  charset!: OrderFileSpec['charset'];

  @ApiProperty({ enum: ORDER_LINE_ENDS })
  @IsIn(ORDER_LINE_ENDS)
  lineEnd!: OrderFileSpec['lineEnd'];

  @ApiProperty()
  @IsBoolean()
  header!: boolean;

  @ApiProperty()
  @IsBoolean()
  wholeQuantities!: boolean;

  @ApiProperty({ type: [OrderFileColumnDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(40)
  @ValidateNested({ each: true })
  @Type(() => OrderFileColumnDto)
  columns!: OrderFileColumnDto[];
}

export class SaveOrderFormatDto {
  @ApiProperty()
  @TrimText()
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name!: string;

  @ApiProperty({ type: OrderFileSpecDto })
  @ValidateNested()
  @Type(() => OrderFileSpecDto)
  spec!: OrderFileSpecDto;
}

export class PreviewOrderFormatDto {
  @ApiProperty({ type: OrderFileSpecDto })
  @ValidateNested()
  @Type(() => OrderFileSpecDto)
  spec!: OrderFileSpecDto;

  @ApiProperty()
  @IsUUID()
  purchaseOrderId!: string;
}

export class OrderTypeDto {
  @ApiProperty()
  @TrimText()
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  name!: string;

  @ApiProperty()
  @TrimText()
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  code!: string;
}

export class SaveOrderSettingDto {
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'null or missing: the default of the supplier.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2147483647)
  brandId?: number | null;

  @ApiProperty({ enum: METHODS })
  @IsIn(METHODS)
  method!: (typeof METHODS)[number];

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsUUID()
  formatId?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(500)
  portalUrl?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  customerNumber?: string | null;

  @ApiProperty({ type: [OrderTypeDto] })
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => OrderTypeDto)
  orderTypes!: OrderTypeDto[];
}

export class SetOrderTypeDto {
  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  orderType?: string | null;
}

export class DownloadOrderFileDto {
  @ApiPropertyOptional({
    description: 'Required once the file was downloaded before.',
  })
  @IsOptional()
  @IsBoolean()
  acknowledgeRepeat?: boolean;
}

export class ConfirmOrderUploadDto {
  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  portalOrderNumber?: string | null;
}

export class OrderTypeResponseDto {
  @ApiProperty()
  name!: string;
  @ApiProperty()
  code!: string;
}

export class OrderSettingResponseDto {
  @ApiProperty()
  id!: string;
  @ApiProperty({ type: Number, nullable: true })
  brandId!: number | null;
  @ApiProperty({ type: String, nullable: true })
  brandName!: string | null;
  @ApiProperty({ enum: METHODS })
  method!: (typeof METHODS)[number];
  @ApiProperty({ type: String, nullable: true })
  formatId!: string | null;
  @ApiProperty({ type: String, nullable: true })
  portalUrl!: string | null;
  @ApiProperty({ type: String, nullable: true })
  customerNumber!: string | null;
  @ApiProperty({ type: [OrderTypeResponseDto] })
  orderTypes!: OrderTypeResponseDto[];
}

export class OrderFormatResponseDto {
  @ApiProperty()
  id!: string;
  @ApiProperty()
  name!: string;
  @ApiProperty()
  kind!: string;
  @ApiProperty({ type: OrderFileSpecDto })
  spec!: OrderFileSpecDto;
}

export class OrderPreviewSourceDto {
  @ApiProperty()
  id!: string;
  @ApiProperty()
  orderNumber!: string;
}

export class OrderFileIssueDto {
  @ApiProperty()
  line!: number;
  @ApiProperty({ enum: ORDER_FIELDS })
  field!: OrderField;
  @ApiProperty()
  code!: string;
}

export class OrderPreviewResponseDto {
  @ApiProperty()
  content!: string;
  @ApiProperty({ type: [OrderFileIssueDto] })
  issues!: OrderFileIssueDto[];
}

export class OrderFileLineDto {
  @ApiProperty()
  lineNumber!: number;
  @ApiProperty()
  partNumber!: string;
  @ApiProperty()
  quantity!: string;
  @ApiProperty()
  description!: string;
}

export class OrderFileGroupDto {
  @ApiProperty()
  settingId!: string;
  @ApiProperty({ enum: METHODS })
  method!: (typeof METHODS)[number];
  @ApiProperty({ type: [String] })
  brandNames!: string[];
  @ApiProperty({ type: String, nullable: true })
  formatName!: string | null;
  @ApiProperty({ type: String, nullable: true })
  portalUrl!: string | null;
  @ApiProperty({ type: [OrderFileLineDto] })
  lines!: OrderFileLineDto[];
  @ApiProperty({ type: [OrderFileIssueDto] })
  issues!: OrderFileIssueDto[];
  @ApiProperty()
  downloadCount!: number;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' })
  uploadedAt!: Date | null;
  @ApiProperty({ type: String, nullable: true })
  portalOrderNumber!: string | null;
  @ApiProperty({ description: 'Changed since it was uploaded.' })
  changed!: boolean;
}

export class OrderFilesResponseDto {
  @ApiProperty({
    description:
      'true: the order is confirmed file by file, not by send / mark as sent.',
  })
  perFile!: boolean;
  @ApiProperty({ type: String, nullable: true })
  orderType!: string | null;
  @ApiProperty({ type: [String] })
  orderTypes!: string[];
  @ApiProperty({
    type: [String],
    description:
      'Brands without a setting; an empty string stands for lines without a brand.',
  })
  missingBrands!: string[];
  @ApiProperty()
  notAtSupplier!: boolean;
  @ApiProperty({ type: [OrderFileGroupDto] })
  files!: OrderFileGroupDto[];
}
