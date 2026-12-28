import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export enum PublicEstimateDecision {
  APPROVE = 'APPROVE',
  DECLINE = 'DECLINE',
}

/** The customer's decision on a sent estimate. Approval needs the confirmations; a decline needs none. */
export class PublicEstimateDecisionDto {
  @ApiProperty({
    enum: PublicEstimateDecision,
    enumName: 'PublicEstimateDecision',
  })
  @IsEnum(PublicEstimateDecision)
  decision!: PublicEstimateDecision;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  typed_full_name?: string;

  @ApiPropertyOptional({
    type: [String],
    description:
      'Keys of the optional tasks the customer declines while approving the rest.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @MaxLength(10, { each: true })
  declined_task_keys?: string[];

  @ApiProperty({
    description:
      'The customer has read the legal blocks shown above the button. Must be true to approve.',
  })
  @IsBoolean()
  legal_blocks_accepted!: boolean;

  @ApiProperty({
    description:
      'The customer has accepted the B2C non-binding declaration (KSchG § 5 Abs 2). Must be true to approve.',
  })
  @IsBoolean()
  b2c_declaration_accepted!: boolean;
}

/** A selection to price before the customer decides; it changes nothing. */
export class PublicEstimateSelectionDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @MaxLength(10, { each: true })
  declined_task_keys!: string[];
}
