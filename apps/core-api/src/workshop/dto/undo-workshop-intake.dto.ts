import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsISO8601, IsOptional, IsUUID, ValidateNested } from 'class-validator';

export class UndoIntakeSlotDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  bayId!: string;

  @ApiProperty({ format: 'date-time' })
  @IsISO8601({ strict: true })
  startAt!: string;

  @ApiProperty({ format: 'date-time' })
  @IsISO8601({ strict: true })
  endAt!: string;
}

export class UndoWorkshopIntakeDto {
  @ApiPropertyOptional({
    type: UndoIntakeSlotDto,
    description: 'New time, when the old one has been booked meanwhile.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => UndoIntakeSlotDto)
  slot?: UndoIntakeSlotDto;
}

export class WorkshopIntakeUndoStatusDto {
  @ApiProperty({
    description: 'The order is an accepted appointment that could be restored.',
  })
  available!: boolean;

  @ApiProperty({
    enum: ['WORK_STARTED', 'SIGNED'],
    nullable: true,
    description: 'Why taking it back is locked.',
  })
  block!: 'WORK_STARTED' | 'SIGNED' | null;
}
