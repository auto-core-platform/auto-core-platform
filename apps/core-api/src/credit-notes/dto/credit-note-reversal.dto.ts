import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  Min,
} from 'class-validator';
import {
  CREDIT_NOTE_REVERSAL_BLOCK_MESSAGES,
  type CreditNoteReversalBlockCode,
} from '../credit-note-reversal.rules.js';

/** Largest value of the version column (int4). */
const MAX_VERSION = 2_147_483_647;

export class ReverseCreditNoteDto {
  @ApiProperty({ minimum: 1, maximum: MAX_VERSION })
  @IsInt()
  @Min(1)
  @Max(MAX_VERSION)
  expectedVersion!: number;

  @ApiPropertyOptional({
    description:
      'Required when money of the credit note was already paid out: that amount, as returned by GET.',
    example: '120.00',
  })
  @IsOptional()
  @IsString()
  @Matches(/^\d+\.\d{2}$/)
  confirmedPayoutAmount?: string;
}

export class CreditNoteReversalStateDto {
  @ApiProperty({
    nullable: true,
    type: String,
    enum: Object.keys(CREDIT_NOTE_REVERSAL_BLOCK_MESSAGES),
  })
  blockedCode!: CreditNoteReversalBlockCode | null;

  @ApiProperty({ example: '0.00' })
  paidOutAmount!: string;

  @ApiProperty({
    description: 'The credit note is from an earlier month than today.',
  })
  earlierMonth!: boolean;
}
