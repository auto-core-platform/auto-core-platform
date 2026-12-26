import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsOptional, IsUUID } from 'class-validator';

export class QueryLeavePlannedOrdersDto {
  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    description:
      'Employee whose orders are listed (OWNER/ADMIN only); defaults to the linked employee',
  })
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @ApiProperty({ type: String, format: 'date', example: '2026-12-21' })
  @IsDateString({ strict: true })
  startOn!: string;

  @ApiProperty({ type: String, format: 'date', example: '2026-12-31' })
  @IsDateString({ strict: true })
  endOn!: string;
}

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
