import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { EstimateDeclineReason } from '@prisma/client';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import {
  DISPLAY_LANGUAGES,
  type DisplayLanguage,
} from '../../common/i18n/display-language.js';

export enum PublicEstimateDecision {
  APPROVE = 'APPROVE',
  DECLINE = 'DECLINE',
}

/** Longest free text a customer can send with a question or a decline. */
export const PUBLIC_ESTIMATE_QUESTION_MAX_LENGTH = 400;
export const PUBLIC_ESTIMATE_DECLINE_COMMENT_MAX_LENGTH = 500;

/** A question about a sent estimate. The estimate stays open. */
export class PublicEstimateQuestionDto {
  @ApiProperty({ maxLength: PUBLIC_ESTIMATE_QUESTION_MAX_LENGTH })
  @IsString()
  @MaxLength(PUBLIC_ESTIMATE_QUESTION_MAX_LENGTH)
  question!: string;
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

  @ApiPropertyOptional({
    enum: EstimateDeclineReason,
    enumName: 'EstimateDeclineReason',
    description: 'Optional reason, only kept with DECLINE.',
  })
  @IsOptional()
  @IsEnum(EstimateDeclineReason)
  decline_reason?: EstimateDeclineReason;

  @ApiPropertyOptional({
    maxLength: PUBLIC_ESTIMATE_DECLINE_COMMENT_MAX_LENGTH,
    description: 'Optional free text, only kept with DECLINE.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(PUBLIC_ESTIMATE_DECLINE_COMMENT_MAX_LENGTH)
  decline_comment?: string;

  @ApiPropertyOptional({
    enum: DISPLAY_LANGUAGES,
    description:
      'The language version of the legal texts the customer saw when deciding. Kept as evidence.',
  })
  @IsOptional()
  @IsIn(DISPLAY_LANGUAGES)
  legal_language?: DisplayLanguage;
}
