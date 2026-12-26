import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsInt,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { MAX_DUNNING_LEVEL } from '../dunning.constants.js';
import {
  DUNNING_DROP_REASONS,
  type DunningDropReason,
} from './dunning-notice.plan.js';

const MAX_POSITIONS = 500;

export class ApproveDunningPositionDto {
  @ApiProperty()
  @IsUUID()
  invoiceId!: string;

  @ApiProperty({ description: 'Level the proposal showed for this invoice.' })
  @IsInt()
  @Min(0)
  @Max(MAX_DUNNING_LEVEL)
  level!: number;
}

export class ApproveDunningDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  legalEntityId!: string;

  @ApiProperty({ type: [ApproveDunningPositionDto] })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(MAX_POSITIONS)
  @ArrayUnique((position: ApproveDunningPositionDto) => position?.invoiceId)
  @ValidateNested({ each: true })
  @Type(() => ApproveDunningPositionDto)
  positions!: ApproveDunningPositionDto[];
}

export class DunningNoticePositionDto {
  @ApiProperty() invoiceId!: string;
  @ApiProperty({ nullable: true, type: String }) invoiceNumber!: string | null;
  @ApiProperty() level!: number;
  @ApiProperty({ description: 'Decimal string, EUR.' }) outstanding!: string;
  @ApiProperty({ nullable: true, type: String, description: 'No VAT.' })
  fee!: string | null;
}

export class DunningNoticeDto {
  @ApiProperty() id!: string;
  @ApiProperty({ description: 'MA-YYYY-NNNN.' }) noticeNumber!: string;
  @ApiProperty() customerId!: string;
  @ApiProperty() level!: number;
  @ApiProperty({ description: 'YYYY-MM-DD (Europe/Vienna).' })
  noticeDate!: string;
  @ApiProperty({ description: 'YYYY-MM-DD.' }) newDeadline!: string;
  @ApiProperty({ description: 'YYYY-MM-DD.' }) retainUntil!: string;
  @ApiProperty({ enum: ['de', 'en'] }) language!: string;
  @ApiProperty() outstandingTotal!: string;
  @ApiProperty({ nullable: true, type: String }) fee!: string | null;
  @ApiProperty({ description: 'Outstanding plus fee.' }) total!: string;
  @ApiProperty({ type: [DunningNoticePositionDto] })
  positions!: DunningNoticePositionDto[];
}

export class DunningDroppedPositionDto {
  @ApiProperty() invoiceId!: string;
  @ApiProperty({ nullable: true, type: String }) invoiceNumber!: string | null;
  @ApiProperty({ enum: DUNNING_DROP_REASONS }) reason!: DunningDropReason;
}

export class DunningApprovalDto {
  @ApiProperty() approvalId!: string;
  @ApiProperty({ type: [DunningNoticeDto] }) notices!: DunningNoticeDto[];
  @ApiProperty({
    type: [DunningDroppedPositionDto],
    description: 'Approved positions left out because they changed meanwhile.',
  })
  dropped!: DunningDroppedPositionDto[];
}
