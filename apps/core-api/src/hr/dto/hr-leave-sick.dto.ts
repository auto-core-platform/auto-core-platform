import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsDateString,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { LeaveRequestResponseDto } from './hr-leave.dto.js';

const MAX_IDS = 20;

export class SickInterruptionDto {
  @ApiProperty({ type: String, format: 'uuid' })
  @IsUUID()
  employeeId!: string;

  @ApiProperty({ type: String, format: 'date', example: '2026-12-29' })
  @IsDateString({ strict: true })
  startOn!: string;

  @ApiProperty({ type: String, format: 'date', example: '2026-12-30' })
  @IsDateString({ strict: true })
  endOn!: string;

  @ApiProperty({
    description:
      'True: the sick days are given back and the vacation is split around them. False: the vacation stays charged.',
  })
  @IsBoolean()
  creditVacation!: boolean;

  @ApiPropertyOptional({ type: String, maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

/** The rows a sick interruption touched; sent back unchanged to undo it. */
export class SickInterruptionUndoDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(MAX_IDS)
  @IsUUID(undefined, { each: true })
  sickLeaveIds!: string[];

  @ApiProperty({ type: [String], description: 'Vacations that were split' })
  @IsArray()
  @ArrayMaxSize(MAX_IDS)
  @IsUUID(undefined, { each: true })
  replacedLeaveIds!: string[];

  @ApiProperty({ type: [String], description: 'Remaining vacation parts' })
  @IsArray()
  @ArrayMaxSize(MAX_IDS)
  @IsUUID(undefined, { each: true })
  createdLeaveIds!: string[];
}

export class SickInterruptionResponseDto {
  @ApiProperty({ type: LeaveRequestResponseDto })
  sickLeave!: LeaveRequestResponseDto;

  @ApiProperty({ example: 1020, description: 'Vacation minutes given back' })
  creditedMinutes!: number;

  @ApiProperty({ type: SickInterruptionUndoDto })
  undo!: SickInterruptionUndoDto;
}
