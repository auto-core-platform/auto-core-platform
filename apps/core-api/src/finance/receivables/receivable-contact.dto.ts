import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CollectionContactOutcome } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { IsCalendarDate } from '../../common/validation/calendar-date.js';

const NOTE_MAX_LENGTH = 500;

export class RecordReceivableContactDto {
  @ApiProperty({
    enum: CollectionContactOutcome,
    enumName: 'CollectionContactOutcome',
  })
  @IsEnum(CollectionContactOutcome)
  outcome!: CollectionContactOutcome;

  @ApiPropertyOptional({ maxLength: NOTE_MAX_LENGTH })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsString()
  @MaxLength(NOTE_MAX_LENGTH)
  note?: string;

  @ApiPropertyOptional({
    format: 'date',
    example: '2026-12-28',
    description:
      'Resubmission day (Vienna). Not in the past, at most one year ahead.',
  })
  @IsOptional()
  @IsCalendarDate('DATE_INVALID')
  followUpOn?: string;
}

export class ReceivableContactDto {
  @ApiProperty({
    enum: CollectionContactOutcome,
    enumName: 'CollectionContactOutcome',
  })
  outcome!: CollectionContactOutcome;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  followUpOn!: string | null;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty({ type: String, nullable: true })
  actorName!: string | null;
}
