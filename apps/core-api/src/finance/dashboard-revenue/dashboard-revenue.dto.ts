import { ApiProperty } from '@nestjs/swagger';

export class DashboardRevenuePeriodDto {
  @ApiProperty() from!: string;
  @ApiProperty() to!: string;
  /** Net amounts as decimal strings; `total` = labor + parts + vehicles + other. */
  @ApiProperty() total!: string;
  @ApiProperty() labor!: string;
  @ApiProperty() parts!: string;
  @ApiProperty() vehicles!: string;
  @ApiProperty() other!: string;
}

export class DashboardRevenueResponseDto {
  @ApiProperty() siteCount!: number;
  @ApiProperty({ type: DashboardRevenuePeriodDto })
  current!: DashboardRevenuePeriodDto;
  @ApiProperty({ type: DashboardRevenuePeriodDto })
  previous!: DashboardRevenuePeriodDto;
}
