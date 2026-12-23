import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, IsString, Matches, Min } from 'class-validator';
import {
  CREDIT_NOTE_REVERSAL_BLOCK_MESSAGES,
  type CreditNoteReversalBlockCode,
} from '../credit-note-reversal.rules.js';

export class ReverseCreditNoteDto {
  @ApiProperty({ minimum: 1 })
  @IsInt()
  @Min(1)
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
