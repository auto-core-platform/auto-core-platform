import { ApiProperty } from '@nestjs/swagger';
import { LaborPauseReason } from '@prisma/client';

export class MechanicLastPauseDto {
  @ApiProperty({
    enum: LaborPauseReason,
    nullable: true,
    description: 'Null when the office ended the time, e.g. at a handover.',
  })
  reason!: LaborPauseReason | null;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  pausedAt!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Name of the colleague who worked on the task last; null when it was the signed-in mechanic.',
  })
  predecessorName!: string | null;
}
