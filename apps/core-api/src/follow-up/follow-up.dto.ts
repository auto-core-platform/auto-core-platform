import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import {
  FollowUpOutcome,
  FollowUpStatus,
  FollowUpSubjectType,
} from '@prisma/client';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';

export class RecordFollowUpDto {
  @ApiProperty({ enum: FollowUpSubjectType })
  @IsEnum(FollowUpSubjectType)
  subject_type!: FollowUpSubjectType;

  @ApiProperty({ description: 'Id of the subject, e.g. the vehicle sale.' })
  @IsUUID()
  subject_id!: string;

  @ApiProperty({ enum: FollowUpOutcome })
  @IsEnum(FollowUpOutcome)
  outcome!: FollowUpOutcome;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string | null;

  @ApiPropertyOptional({
    type: String,
    format: 'date',
    nullable: true,
    description:
      'Resubmission day (YYYY-MM-DD, Europe/Vienna). Not in the past, at most one year ahead.',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'follow_up_on must be in YYYY-MM-DD format.',
  })
  follow_up_on?: string | null;
}

/** Upper bound of the notices one call can cover. */
export const MAX_NOTICES_PER_FOLLOW_UP = 20;

/** Body of the vehicle-notice follow-up route: one call, one result for several notices of one vehicle (AUT-3676). */
export class RecordVehicleNoticeFollowUpDto extends OmitType(
  RecordFollowUpDto,
  ['subject_type', 'subject_id'] as const,
) {
  @ApiProperty({
    type: [String],
    minItems: 1,
    maxItems: MAX_NOTICES_PER_FOLLOW_UP,
    description: 'Open campaigns or recalls of the same vehicle.',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_NOTICES_PER_FOLLOW_UP)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  notice_ids!: string[];
}

/** Body of the estimate-version follow-up route: the subject is the path parameter. */
export class RecordEstimateFollowUpDto extends OmitType(RecordFollowUpDto, [
  'subject_type',
  'subject_id',
] as const) {}

export class FollowUpHistoryQueryDto {
  @ApiProperty({ enum: FollowUpSubjectType })
  @IsEnum(FollowUpSubjectType)
  subject_type!: FollowUpSubjectType;

  @ApiProperty()
  @IsUUID()
  subject_id!: string;
}

export class FollowUpEntryResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: FollowUpOutcome })
  outcome!: FollowUpOutcome;

  @ApiProperty({ enum: FollowUpStatus })
  status!: FollowUpStatus;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  follow_up_on!: string | null;

  @ApiProperty({ type: String, nullable: true })
  actor_name!: string | null;

  @ApiProperty()
  created_at!: string;

  @ApiProperty()
  is_current!: boolean;
}

export class FollowUpHistoryResponseDto {
  @ApiProperty({ type: [FollowUpEntryResponseDto] })
  data!: FollowUpEntryResponseDto[];
}
