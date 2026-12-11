import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsIn,
  IsOptional,
  IsUUID,
  Matches,
} from 'class-validator';

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export class WorkshopKpiReportQueryDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  siteId!: string;

  @ApiProperty({ format: 'date' })
  @IsDateString({ strict: true })
  @Matches(DATE_ONLY_PATTERN)
  from!: string;

  @ApiProperty({ format: 'date' })
  @IsDateString({ strict: true })
  @Matches(DATE_ONLY_PATTERN)
  to!: string;

  @ApiPropertyOptional({
    enum: ['mechanic', 'week', 'month'],
    default: 'mechanic',
  })
  @IsOptional()
  @IsIn(['mechanic', 'week', 'month'])
  groupBy: 'mechanic' | 'week' | 'month' = 'mechanic';
}

export class WorkshopKpiReportRowDto {
  @ApiProperty() key!: string;
  @ApiProperty({ type: String, nullable: true }) mechanic_id!: string | null;
  @ApiProperty({ type: String, nullable: true }) mechanic_name!: string | null;
  @ApiProperty() mechanic_inactive!: boolean;
  @ApiProperty() period!: string;
  @ApiProperty() available_hours!: string;
  @ApiProperty() clocked_hours!: string;
  @ApiProperty() sold_hours!: string;
  @ApiProperty() labor_net_revenue!: string;
  @ApiProperty() parts_net_revenue!: string;
  @ApiProperty({ type: String, nullable: true }) utilisation_percent!:
    string | null;
  @ApiProperty({ type: String, nullable: true }) productivity_percent!:
    string | null;
  @ApiProperty() closed_orders!: number;
  @ApiProperty({ type: String, nullable: true })
  average_net_revenue_per_order!: string | null;
  @ApiProperty() open_labor_entry_count!: number;
}

export class WorkshopKpiSlowMoverDto {
  @ApiProperty() catalog_item_id!: string;
  @ApiProperty() sku!: string;
  @ApiProperty() name!: string;
  @ApiProperty() quantity_on_hand!: string;
  @ApiProperty({ type: String, nullable: true }) stock_value!: string | null;
  @ApiProperty({ type: Number, nullable: true }) days_since_last_issue!:
    number | null;
}

export class WorkshopKpiPartsTurnoverDto {
  @ApiProperty() issued_cost!: string;
  @ApiProperty({ type: String, nullable: true }) average_stock_value!:
    string | null;
  @ApiProperty({ type: String, nullable: true }) turnover!: string | null;
  @ApiProperty() unvalued_stock_item_count!: number;
  @ApiProperty({ type: [WorkshopKpiSlowMoverDto] })
  slow_movers!: WorkshopKpiSlowMoverDto[];
}

export class WorkshopKpiThroughputPeriodDto {
  @ApiProperty() period!: string;
  @ApiProperty({
    description: 'Orders whose last labor entry ended in the period.',
  })
  completed_orders!: number;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Average hours from completed check-in to last labor entry.',
  })
  avg_lead_time_hours!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Average hours from last labor entry to first final invoice.',
  })
  avg_ready_to_invoice_hours!: string | null;
}

export class WorkshopKpiLongestOrderDto {
  @ApiProperty() workshop_order_id!: string;
  @ApiProperty() order_number!: string;
  @ApiProperty() vehicle_label!: string;
  @ApiProperty({ format: 'date-time' }) intake_at!: string;
  @ApiProperty({ format: 'date-time' }) completed_at!: string;
  @ApiProperty() lead_time_hours!: string;
}

export class WorkshopKpiThroughputDto {
  @ApiProperty({ type: [WorkshopKpiThroughputPeriodDto] })
  periods!: WorkshopKpiThroughputPeriodDto[];
  @ApiProperty({ type: WorkshopKpiThroughputPeriodDto })
  totals!: WorkshopKpiThroughputPeriodDto;
  @ApiProperty({ type: [WorkshopKpiLongestOrderDto] })
  longest_orders!: WorkshopKpiLongestOrderDto[];
}

export class WorkshopKpiReportMetaDto {
  @ApiProperty({ format: 'date' }) from!: string;
  @ApiProperty({ format: 'date' }) to!: string;
  @ApiProperty({
    format: 'date',
    description:
      'Last day counted for available hours: min(to, today in the site time zone). Earlier than from when the whole range is in the future.',
  })
  effective_to!: string;
  @ApiProperty() timezone!: string;
  @ApiProperty({ enum: ['mechanic', 'week', 'month'] }) groupBy!: string;
  @ApiProperty() unassigned_mechanic_count!: number;
}

export class WorkshopKpiReportResponseDto {
  @ApiProperty({ type: [WorkshopKpiReportRowDto] })
  data!: WorkshopKpiReportRowDto[];
  @ApiProperty({ type: WorkshopKpiReportMetaDto })
  meta!: WorkshopKpiReportMetaDto;
  @ApiProperty({ type: WorkshopKpiReportRowDto })
  totals!: WorkshopKpiReportRowDto;
  @ApiProperty({ type: WorkshopKpiPartsTurnoverDto })
  parts_turnover!: WorkshopKpiPartsTurnoverDto;
  @ApiProperty({ type: WorkshopKpiThroughputDto })
  throughput!: WorkshopKpiThroughputDto;
}
