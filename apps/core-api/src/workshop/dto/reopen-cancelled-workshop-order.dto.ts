import { ApiProperty } from '@nestjs/swagger';
import { WorkshopOrderResponseDto } from './workshop-response.dto.js';

export class ReopenWorkshopOrderPartConflictDto {
  @ApiProperty()
  description!: string;

  @ApiProperty({ description: 'Quantity that could not be reserved again.' })
  quantity!: number;
}

export class ReopenWorkshopOrderConflictsDto {
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Bay that is taken meanwhile; the order came back without it.',
  })
  bayName!: string | null;

  @ApiProperty({ description: 'The appointment time has already passed.' })
  appointmentPast!: boolean;

  @ApiProperty({ type: [ReopenWorkshopOrderPartConflictDto] })
  parts!: ReopenWorkshopOrderPartConflictDto[];

  @ApiProperty({
    description: 'Sent estimates stay expired and must be sent again.',
  })
  estimateWithdrawn!: boolean;

  @ApiProperty({
    description: 'The customer had been emailed about the cancellation.',
  })
  customerNotified!: boolean;
}

export class ReopenWorkshopOrderResponseDto {
  @ApiProperty({ type: () => WorkshopOrderResponseDto })
  order!: WorkshopOrderResponseDto;

  @ApiProperty({ type: () => ReopenWorkshopOrderConflictsDto })
  conflicts!: ReopenWorkshopOrderConflictsDto;
}
