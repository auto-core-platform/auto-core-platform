import { ApiProperty } from '@nestjs/swagger';

/** AUT-2539: the customer is blocked for calls from now on; who and when are also in the audit log. */
export class EstimateNoCallsResponseDto {
  @ApiProperty({ format: 'uuid' })
  customer_id!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  blocked_at!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  blocked_by_member_id!: string | null;
}
