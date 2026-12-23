import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { CustomerResponseDto } from '../dto/customer-response.dto.js';

const SIDES = ['source', 'target'] as const;
type Side = (typeof SIDES)[number];

export class CustomerMergeFieldSourcesDto {
  @ApiPropertyOptional({ enum: SIDES })
  @IsOptional()
  @IsIn(SIDES)
  name?: Side;

  @ApiPropertyOptional({ enum: SIDES })
  @IsOptional()
  @IsIn(SIDES)
  email?: Side;

  @ApiPropertyOptional({ enum: SIDES })
  @IsOptional()
  @IsIn(SIDES)
  phone?: Side;

  @ApiPropertyOptional({ enum: SIDES })
  @IsOptional()
  @IsIn(SIDES)
  address?: Side;

  @ApiPropertyOptional({ enum: SIDES })
  @IsOptional()
  @IsIn(SIDES)
  vatId?: Side;

  @ApiPropertyOptional({ enum: SIDES })
  @IsOptional()
  @IsIn(SIDES)
  paymentTerms?: Side;

  @ApiPropertyOptional({ enum: SIDES })
  @IsOptional()
  @IsIn(SIDES)
  language?: Side;
}

export class MergeCustomerDto {
  @ApiProperty({ description: 'The record that stays.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  targetCustomerId!: string;

  @ApiPropertyOptional({ type: CustomerMergeFieldSourcesDto })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => CustomerMergeFieldSourcesDto)
  fieldSources?: CustomerMergeFieldSourcesDto;
}

export class CustomerMergeRecordCountsDto {
  @ApiProperty() vehicles!: number;
  @ApiProperty() workshopOrders!: number;
  @ApiProperty() salesOrders!: number;
  @ApiProperty() invoices!: number;
  @ApiProperty() legacyDocuments!: number;
  @ApiProperty() tyreSets!: number;
  @ApiProperty() notes!: number;
}

export class CustomerMergePartyDto {
  @ApiProperty({ type: CustomerResponseDto })
  customer!: CustomerResponseDto;

  @ApiProperty({ type: CustomerMergeRecordCountsDto })
  counts!: CustomerMergeRecordCountsDto;
}

export class CustomerMergePreviewDto {
  @ApiProperty({ type: CustomerMergePartyDto })
  source!: CustomerMergePartyDto;

  @ApiProperty({ type: CustomerMergePartyDto })
  target!: CustomerMergePartyDto;

  @ApiProperty({ type: CustomerMergeFieldSourcesDto })
  defaultFieldSources!: CustomerMergeFieldSourcesDto;

  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Error code that would refuse this merge, if any.',
  })
  blockedBy!: string | null;
}

export class CustomerMergeResultDto {
  @ApiProperty() targetCustomerId!: string;
}
