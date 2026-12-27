import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { LaborPauseReason } from '@prisma/client';

/**
 * Allowed pause reasons for the Pause endpoint.
 * AUTO_SHIFT_CLOSE (nightly scheduler) and ATTENDANCE_PUNCH (set by the
 * attendance punch) are reserved and excluded here.
 */
const PAUSE_REASONS = [
  LaborPauseReason.WAITING_PARTS,
  LaborPauseReason.WAITING_CUSTOMER,
  LaborPauseReason.OTHER,
] as const;

export type MechanicPauseReason = (typeof PAUSE_REASONS)[number];

/**
 * Allowed previous-task pause reasons for the Switch endpoint.
 */
const SWITCH_PAUSE_REASONS = [
  LaborPauseReason.WAITING_PARTS,
  LaborPauseReason.WAITING_CUSTOMER,
  LaborPauseReason.SWITCHED_TO_HIGHER_PRIORITY,
] as const;

export type MechanicSwitchPreviousPauseReason =
  (typeof SWITCH_PAUSE_REASONS)[number];

/** Shared flag: also clock in when the mechanic is not clocked in (AUT-1492). */
export class StartTaskDto {
  @ApiProperty({
    required: false,
    description:
      'Clock in first when the mechanic is not clocked in. Without it, starting while clocked out, paused or at the doctor returns 409 MECHANIC_ATTENDANCE_REQUIRED.',
  })
  @IsOptional()
  @IsBoolean()
  clockIn?: boolean;
}

export class PauseTaskDto {
  @ApiProperty({
    enum: PAUSE_REASONS,
    description:
      'Reason for pausing the task. AUTO_SHIFT_CLOSE is reserved for the scheduler.',
  })
  @IsIn(PAUSE_REASONS)
  pauseReason!: MechanicPauseReason;

  @ApiPropertyOptional({
    maxLength: 200,
    description:
      'Short note for the pause reason, shown on the workshop board. Only stored for OTHER.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  pauseNote?: string;
}

export class SwitchTaskDto extends StartTaskDto {
  @ApiProperty({
    enum: SWITCH_PAUSE_REASONS,
    description:
      'Pause reason applied to the task being vacated. Determines the resulting status of the previous task.',
  })
  @IsIn(SWITCH_PAUSE_REASONS)
  previousPauseReason!: MechanicSwitchPreviousPauseReason;
}

const UNDO_ACTIONS = ['START', 'COMPLETE'] as const;

export class UndoTaskActionDto {
  @ApiProperty({
    enum: UNDO_ACTIONS,
    description:
      'The action to take back: START covers a switch, COMPLETE a completion.',
  })
  @IsIn(UNDO_ACTIONS)
  action!: (typeof UNDO_ACTIONS)[number];
}
