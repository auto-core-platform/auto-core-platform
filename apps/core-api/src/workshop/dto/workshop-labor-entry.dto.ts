import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { LaborPauseReason } from '@prisma/client';
import { IsDateString, IsOptional, IsString, MaxLength } from 'class-validator';

/** Office correction of one clocked time entry of a task (AUT-3001). The reason is mandatory and logged. */
export class CorrectWorkshopLaborEntryDto {
  @ApiPropertyOptional({
    type: String,
    format: 'date-time',
    description: 'New start; unchanged when omitted.',
  })
  @IsOptional()
  @IsDateString({ strict: true })
  startedAt?: string;

  @ApiProperty({ type: String, format: 'date-time', description: 'New end.' })
  @IsDateString({ strict: true })
  endedAt!: string;

  /** A missing or blank reason is rejected by the service with `ATTENDANCE_NOTE_REQUIRED`. */
  @ApiProperty({ type: String })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason!: string;
}

export class WorkshopLaborEntryDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  employeeId!: string;

  @ApiProperty()
  employeeName!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  startedAt!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  endedAt!: string | null;

  @ApiProperty({
    enum: LaborPauseReason,
    enumName: 'LaborPauseReason',
    nullable: true,
  })
  pauseReason!: LaborPauseReason | null;

  @ApiProperty({
    description:
      'Clocked time lies (partly) outside the attendance of the employee: check it.',
  })
  needsReview!: boolean;
}
