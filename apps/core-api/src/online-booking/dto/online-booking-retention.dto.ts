import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';

export class BookingRetentionPeriodsDto {
  @ApiProperty() unverifiedDays!: number;
  @ApiProperty() decidedDays!: number;
}

export class BookingRetentionStatusDto extends BookingRetentionPeriodsDto {
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  approvedAt!: string | null;
  @ApiProperty() toDelete!: number;
  @ApiProperty() toAnonymize!: number;
}

export class SetBookingRetentionHoldDto {
  @ApiProperty()
  @IsBoolean()
  hold!: boolean;
}

export class BookingRetentionHoldResponseDto {
  @ApiProperty() requestId!: string;
  @ApiProperty() retentionHold!: boolean;
}
