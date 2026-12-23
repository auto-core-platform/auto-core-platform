import { ApiProperty } from '@nestjs/swagger';
import { EmployeeRole } from '@prisma/client';
import { IsInt, Max, Min } from 'class-validator';
import { IsCalendarDate } from '../../common/validation/calendar-date.js';

export class SetEmployeeProductivityDto {
  @ApiProperty({ format: 'date' })
  @IsCalendarDate('DATE_INVALID')
  effectiveFrom!: string;

  @ApiProperty({ minimum: 0, maximum: 100 })
  @IsInt()
  @Min(0)
  @Max(100)
  productivePercent!: number;
}

export class EmployeeProductivityEntryDto {
  @ApiProperty({
    type: String,
    format: 'date',
    nullable: true,
    description: 'Null for the initial value that applies from the start.',
  })
  effectiveFrom!: string | null;

  @ApiProperty()
  productivePercent!: number;

  @ApiProperty({ enum: EmployeeRole, enumName: 'EmployeeRole' })
  role!: EmployeeRole;
}

export class EmployeeProductivityResponseDto {
  @ApiProperty({ description: 'Share in effect today.' })
  currentPercent!: number;

  @ApiProperty({ type: [EmployeeProductivityEntryDto] })
  entries!: EmployeeProductivityEntryDto[];
}
