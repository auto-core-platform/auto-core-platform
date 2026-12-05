import { ApiProperty } from '@nestjs/swagger';
import { IsISO8601, IsUUID } from 'class-validator';

export class PublicSlotsQueryDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  appointmentTypeId!: string;

  @ApiProperty({ description: 'Range start as an ISO-8601 instant' })
  @IsISO8601()
  from!: string;

  @ApiProperty({
    description: 'Range end as an ISO-8601 instant, at most 8 days after from',
  })
  @IsISO8601()
  to!: string;
}

export class PublicSlotDto {
  @ApiProperty()
  startAt!: string;

  @ApiProperty()
  endAt!: string;
}

export class PublicAppointmentTypeDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  durationMinutes!: number;
}

export class PublicSlotsResponseDto {
  @ApiProperty()
  timezone!: string;

  @ApiProperty({ type: PublicAppointmentTypeDto })
  appointmentType!: PublicAppointmentTypeDto;

  @ApiProperty({ type: [PublicSlotDto] })
  slots!: PublicSlotDto[];
}
