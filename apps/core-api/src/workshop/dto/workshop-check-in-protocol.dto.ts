import { ApiProperty } from '@nestjs/swagger';

export class WorkshopCheckInProtocolEmailResponseDto {
  @ApiProperty()
  sentTo!: string;
}
