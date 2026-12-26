import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  CostBearer,
  LegacyDocumentLineType,
  LegacyDocumentOrigin,
  LegacyDocumentType,
} from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class ListLegacyDocumentsQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  vehicle_id?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  customer_id?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ description: 'Opaque cursor of the previous page' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  cursor?: string;
}

export class LegacyDocumentSummaryDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: LegacyDocumentType, enumName: 'LegacyDocumentType' })
  doc_type!: LegacyDocumentType;
  @ApiProperty({
    enum: LegacyDocumentOrigin,
    enumName: 'LegacyDocumentOrigin',
  })
  origin!: LegacyDocumentOrigin;
  @ApiProperty() doc_no!: string;
  @ApiProperty({ format: 'date' }) doc_date!: string;
  @ApiProperty({ type: String, nullable: true }) order_no!: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'uuid' })
  customer_id!: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'uuid' })
  vehicle_id!: string | null;
  @ApiProperty({ type: String, nullable: true }) vin_snapshot!: string | null;
  @ApiProperty({ type: Number, nullable: true }) mileage!: number | null;
  @ApiProperty() currency!: string;
  @ApiProperty() net_total!: string;
  @ApiProperty() vat_total!: string;
  @ApiProperty() gross_total!: string;
  @ApiProperty({ enum: ['LINES', 'SUMMARY'] }) detail_level!: string;
  @ApiProperty({ type: String, nullable: true }) summary_text!: string | null;
  @ApiProperty() has_pdf!: boolean;
  @ApiProperty() legal_hold!: boolean;
}

export class LegacyDocumentListResponseDto {
  @ApiProperty({ type: [LegacyDocumentSummaryDto] })
  data!: LegacyDocumentSummaryDto[];
  @ApiProperty({ type: String, nullable: true }) next_cursor!: string | null;
}

export class LegacyDocumentLineDto {
  @ApiProperty() line_no!: number;
  @ApiProperty({
    enum: LegacyDocumentLineType,
    enumName: 'LegacyDocumentLineType',
  })
  line_type!: LegacyDocumentLineType;
  @ApiProperty() code!: string;
  @ApiProperty() description!: string;
  @ApiProperty() quantity!: string;
  @ApiProperty() unit!: string;
  @ApiProperty() unit_price!: string;
  @ApiProperty() discount_pct!: string;
  @ApiProperty() net!: string;
  @ApiProperty() vat_rate!: string;
  @ApiProperty() vat!: string;
  @ApiProperty() gross!: string;
  @ApiProperty({ type: String, nullable: true }) vat_note!: string | null;
  @ApiProperty({ enum: CostBearer, enumName: 'CostBearer', nullable: true })
  cost_bearer!: CostBearer | null;
  @ApiProperty({ type: String, nullable: true })
  cost_bearer_label!: string | null;
}

export class LegacyDocumentJobDto {
  @ApiProperty({ type: String, nullable: true }) job_no!: string | null;
  @ApiProperty({ type: String, nullable: true }) job_text!: string | null;
  @ApiProperty({ enum: CostBearer, enumName: 'CostBearer', nullable: true })
  cost_bearer!: CostBearer | null;
  @ApiProperty({ type: [LegacyDocumentLineDto] })
  lines!: LegacyDocumentLineDto[];
}

export class LegacyDocumentVatBucketDto {
  @ApiProperty() tax_code!: string;
  @ApiProperty() vat_rate!: string;
  @ApiProperty({ type: String, nullable: true }) vat_note!: string | null;
  @ApiProperty() net!: string;
  @ApiProperty() vat!: string;
  @ApiProperty() gross!: string;
}

export class LegacyDocumentLinkDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() doc_no!: string;
}

export class LegacyDocumentDetailDto extends LegacyDocumentSummaryDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Number of the invoice a credit memo corrects, as imported',
  })
  corrected_doc_no!: string | null;
  @ApiProperty({ type: LegacyDocumentLinkDto, nullable: true })
  corrected_document!: LegacyDocumentLinkDto | null;
  @ApiProperty({ type: [LegacyDocumentLinkDto] })
  credited_by!: LegacyDocumentLinkDto[];
  @ApiProperty({ type: String, nullable: true, format: 'uuid' })
  bill_to_customer_id!: string | null;
  @ApiProperty({ type: String, nullable: true, format: 'date' })
  due_date!: string | null;
  @ApiProperty() source_system!: string;
  @ApiProperty() payload_sha256!: string;
  @ApiProperty({ type: String, nullable: true }) file_sha256!: string | null;
  @ApiProperty({ format: 'date' }) retain_until!: string;
  @ApiProperty({ type: [LegacyDocumentVatBucketDto] })
  vat_breakdown!: LegacyDocumentVatBucketDto[];
  @ApiProperty({ type: [LegacyDocumentJobDto] })
  jobs!: LegacyDocumentJobDto[];
}

export class SetLegacyDocumentHoldDto {
  @ApiProperty()
  @IsBoolean()
  legal_hold!: boolean;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
