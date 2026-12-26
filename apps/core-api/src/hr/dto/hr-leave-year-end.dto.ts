import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class QueryLeaveYearEndDto {
  @ApiPropertyOptional({ type: Number, description: 'Year to carry over from' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  fromYear?: number;
}

export class LeaveCarryoverItemDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  employeeId!: string;

  @ApiPropertyOptional({
    type: Number,
    minimum: 0,
    description:
      'Changed value, net of strikes; without it the open rest is carried over',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  minutes?: number;
}

export class ApplyLeaveCarryoverDto {
  @ApiProperty({ type: Number, example: 2026 })
  @IsInt()
  @Min(2000)
  @Max(2100)
  fromYear!: number;

  @ApiProperty({ type: () => [LeaveCarryoverItemDto] })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => LeaveCarryoverItemDto)
  items!: LeaveCarryoverItemDto[];
}

export class CreateLeaveForfeitureDto {
  @ApiProperty({ type: Number, example: 2025 })
  @IsInt()
  @Min(2000)
  @Max(2100)
  originYear!: number;

  @ApiProperty({ type: Number, minimum: 1 })
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  minutes!: number;

  @ApiProperty({ maxLength: 500 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class LeaveYearEndLotDto {
  @ApiProperty() originYear!: number;
  @ApiProperty() minutes!: number;
  @ApiProperty({ example: '2028-12-31' }) expiresOn!: string;
  @ApiProperty({ description: 'Within six months of the expiry date' })
  expiring!: boolean;
  @ApiProperty({ description: 'Carried leave that may be struck' })
  strikable!: boolean;
}

export class LeaveForfeitureDto {
  @ApiProperty() id!: string;
  @ApiProperty() originYear!: number;
  @ApiProperty() minutes!: number;
  @ApiProperty() reason!: string;
  @ApiProperty() createdAt!: Date;
}

export class LeaveYearEndEmployeeDto {
  @ApiProperty() employeeId!: string;
  @ApiProperty() name!: string;
  @ApiProperty() averageWorkdayMinutes!: number;
  @ApiProperty({ description: 'Sees reminders in the app' })
  hasLogin!: boolean;
  @ApiProperty({
    description:
      'Rest of fromYear in minutes of the following working week, may be negative',
  })
  restMinutes!: number;
  @ApiProperty({ description: 'Open rest less strikes of the following year' })
  proposedMinutes!: number;
  @ApiProperty({ description: 'Carryover stored in the following year' })
  carryoverMinutes!: number;
  @ApiProperty({
    enum: ['OPEN', 'DONE', 'OUTDATED', 'MANUAL', 'NONE'],
    description: 'MANUAL: a differing carryover was typed by hand',
  })
  status!: 'OPEN' | 'DONE' | 'OUTDATED' | 'MANUAL' | 'NONE';
  @ApiProperty({ type: () => [LeaveYearEndLotDto] })
  lots!: LeaveYearEndLotDto[];
  @ApiProperty({ type: () => [LeaveForfeitureDto] })
  forfeitures!: LeaveForfeitureDto[];
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lastReminderAt!: Date | null;
}

export class LeaveYearEndResponseDto {
  @ApiProperty() fromYear!: number;
  @ApiProperty() toYear!: number;
  @ApiProperty() currentYear!: number;
  @ApiProperty({ enum: ['AT', 'DE'] }) country!: 'AT' | 'DE';
  @ApiProperty({ type: () => [LeaveYearEndEmployeeDto] })
  employees!: LeaveYearEndEmployeeDto[];
}

export class MyLeaveReminderDto {
  @ApiProperty() year!: number;
  @ApiProperty() minutes!: number;
  @ApiProperty({ type: String, nullable: true }) expiresOn!: string | null;
  @ApiProperty() sentAt!: Date;
}
