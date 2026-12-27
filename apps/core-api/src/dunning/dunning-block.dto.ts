import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DunningBlockReason } from '@prisma/client';
import { IsDateString, IsEnum, IsOptional } from 'class-validator';

export class SetDunningBlockDto {
  /** Optional at DTO level so a missing reason is answered with 422 (business rule), not 400. */
  @ApiPropertyOptional({
    enum: DunningBlockReason,
    enumName: 'DunningBlockReason',
  })
  @IsOptional()
  @IsEnum(DunningBlockReason)
  reason?: DunningBlockReason | null;

  @ApiPropertyOptional({
    type: String,
    description: 'Block ends after this calendar day (YYYY-MM-DD).',
    nullable: true,
  })
  @IsOptional()
  @IsDateString({ strict: true })
  blockUntil?: string | null;
}

export class DunningBlockStateDto {
  @ApiProperty()
  blocked!: boolean;

  @ApiProperty({
    enum: DunningBlockReason,
    enumName: 'DunningBlockReason',
    nullable: true,
  })
  reason!: DunningBlockReason | null;

  @ApiProperty({ type: String, nullable: true, description: 'YYYY-MM-DD' })
  blockUntil!: string | null;
}
