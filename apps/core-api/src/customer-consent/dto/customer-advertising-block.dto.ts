import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export const ADVERTISING_BLOCK_REASON_MAX_LENGTH = 500;

export class RemoveAdvertisingBlockDto {
  @ApiPropertyOptional({
    maxLength: ADVERTISING_BLOCK_REASON_MAX_LENGTH,
    description: 'Why the block is removed.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(ADVERTISING_BLOCK_REASON_MAX_LENGTH)
  reason?: string;

  @ApiPropertyOptional({
    description: 'A proven marketing consent recorded after the block was set.',
  })
  @IsOptional()
  @IsUUID()
  consent_event_id?: string;
}

export class MarketingBlockStateDto {
  @ApiProperty()
  active!: boolean;

  @ApiProperty({ type: String, nullable: true, enum: ['IMPORT', 'PERSON'] })
  origin!: 'IMPORT' | 'PERSON' | null;

  @ApiProperty({ type: String, nullable: true, format: 'date-time' })
  set_at!: string | null;

  @ApiProperty({ type: String, nullable: true })
  set_by_name!: string | null;

  @ApiProperty({ type: String, nullable: true, format: 'date-time' })
  removed_at!: string | null;

  @ApiProperty({ type: String, nullable: true })
  removed_by_name!: string | null;

  @ApiProperty({ type: String, nullable: true })
  removal_reason!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Latest proven marketing consent recorded after the block; it can serve as removal evidence.',
  })
  consent_event_id!: string | null;
}

export class AdvertisingBlockResponseDto {
  @ApiProperty()
  customer_id!: string;

  @ApiProperty({ type: MarketingBlockStateDto })
  mail_stop!: MarketingBlockStateDto;

  @ApiProperty({ type: MarketingBlockStateDto })
  privacy_objection!: MarketingBlockStateDto;
}
