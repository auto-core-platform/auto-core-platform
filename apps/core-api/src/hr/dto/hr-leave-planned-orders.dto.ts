import { ApiProperty, PickType } from '@nestjs/swagger';
import { QueryLeavePreviewDto } from './hr-leave.dto.js';

/** Same employee and range parameters (and validation) as the leave preview. */
export class QueryLeavePlannedOrdersDto extends PickType(QueryLeavePreviewDto, [
  'employeeId',
  'startOn',
  'endOn',
] as const) {}

export class LeavePlannedOrderDto {
  @ApiProperty({ format: 'uuid' })
  orderId!: string;

  @ApiProperty({ example: 'WO-2026-0001' })
  orderNumber!: string;

  @ApiProperty({ type: String, nullable: true, example: 'Graz' })
  siteName!: string | null;

  @ApiProperty({
    description: "True when the order is not at the caller's active site",
  })
  otherSite!: boolean;

  @ApiProperty({ type: String, format: 'date-time' })
  scheduledStartAt!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  scheduledEndAt!: string | null;
}

export class LeavePlannedOrdersResponseDto {
  @ApiProperty({
    type: [LeavePlannedOrderDto],
    description:
      'All open scheduled orders overlapping the range, earliest first',
  })
  orders!: LeavePlannedOrderDto[];
}
