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

  @ApiPropertyOptional({
    enum: ['range', 'week', 'month'],
    default: 'range',
    description:
      'With groupBy=mechanic: split each mechanic row per week/month (matrix). Ignored for week/month grouping.',
  })
  @IsOptional()
  @IsIn(['range', 'week', 'month'])
  period?: 'range' | 'week' | 'month';
}

export class WorkshopKpiReportRowDto {
  @ApiProperty() key!: string;
  @ApiProperty({ type: String, nullable: true }) mechanic_id!: string | null;
  @ApiProperty({ type: String, nullable: true }) mechanic_name!: string | null;
  @ApiProperty() mechanic_inactive!: boolean;
  @ApiProperty({
    description: 'Apprentice at the end of the row period (effective-dated).',
  })
  mechanic_apprentice!: boolean;
  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Productive share at the end of the row period; null for rows without a person.',
  })
  mechanic_productive_percent!: number | null;
  @ApiProperty({
    description:
      'True when fewer than 3 people stand behind the figures and the caller may not see them per person: hours, percentages, labor, parts and fee revenue and hourly rates are null.',
  })
  figures_hidden!: boolean;
  @ApiProperty({
    description: 'Total net revenue of the row; shown to every report reader.',
  })
  net_revenue!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Clocked hours of days with a productive share: the basis of utilisation_percent.',
  })
  utilisation_clocked_hours!: string | null;
  @ApiProperty() period!: string;
  @ApiProperty({
    description:
      'First day (YYYY-MM-DD) of the period inside the report range.',
  })
  period_start!: string;
  @ApiProperty({
    description: 'Last day (YYYY-MM-DD) of the period inside the report range.',
  })
  period_end!: string;
  @ApiProperty({
    description: 'True when the report range cuts the week or month short.',
  })
  period_partial!: boolean;
  @ApiProperty({ type: String, nullable: true }) available_hours!:
    string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Present hours from attendance events (clock-in until the next event, breaks excluded) on days scheduled at the site. Null without hr.attendance.read.',
  })
  attended_hours!: string | null;
  @ApiProperty({ type: String, nullable: true }) clocked_hours!: string | null;
  @ApiProperty({ type: String, nullable: true }) sold_hours!: string | null;
  @ApiProperty({ type: String, nullable: true }) labor_net_revenue!:
    string | null;
  @ApiProperty({ type: String, nullable: true }) parts_net_revenue!:
    string | null;
  @ApiProperty({ type: String, nullable: true }) fees_net_revenue!:
    string | null;
  @ApiProperty({ type: String, nullable: true }) utilisation_percent!:
    string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Sold / clocked hours in percent; null under 1 clocked hour.',
  })
  productivity_percent!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Order time (clocked hours) divided by attended hours, in %.',
  })
  presence_utilisation_percent!: string | null;
  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Past scheduled working days without any clock-in, without booked leave and not a closed holiday. Null without hr.attendance.read.',
  })
  missing_attendance_days!: number | null;
  @ApiProperty() closed_orders!: number;
  @ApiProperty({ type: String, nullable: true })
  average_net_revenue_per_order!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Labour net revenue / sold (invoiced) hours; null at 0 hours.',
  })
  effective_hourly_rate!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Labour net revenue / clocked hours; null under 1 clocked hour.',
  })
  revenue_per_clocked_hour!: string | null;
  @ApiProperty() open_labor_entry_count!: number;
}

export class WorkshopKpiSlowMoverDto {
  @ApiProperty() catalog_item_id!: string;
  @ApiProperty() sku!: string;
  @ApiProperty() name!: string;
  @ApiProperty() quantity_on_hand!: string;
  @ApiProperty({ type: String, nullable: true }) stock_value!: string | null;
  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Null when the part was never issued, or when last_issue_unknown is true.',
  })
  days_since_last_issue!: number | null;
  @ApiProperty({
    description:
      'True when no issue is known but the part was already there before ACP.',
  })
  last_issue_unknown!: boolean;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Last receipt (YYYY-MM-DD) in ACP or taken over; opening stock is no receipt. Null when unknown.',
  })
  last_receipt_date!: string | null;
}

export class WorkshopKpiPartsTurnoverDto {
  @ApiProperty() issued_cost!: string;
  @ApiProperty() workshop_issued_cost!: string;
  @ApiProperty() counter_issued_cost!: string;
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
    description:
      'First day (YYYY-MM-DD) of the period inside the report range.',
  })
  period_start!: string;
  @ApiProperty({
    description: 'Last day (YYYY-MM-DD) of the period inside the report range.',
  })
  period_end!: string;
  @ApiProperty({
    description: 'True when the report range cuts the week or month short.',
  })
  period_partial!: boolean;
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
    description:
      'Average calendar days (site time zone) from last labor entry to first final invoice date. Orders invoiced before the last labor entry are excluded.',
  })
  avg_ready_to_invoice_days!: string | null;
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

export class WorkshopKpiUnbilledWorkDto {
  @ApiProperty() order_count!: number;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Labor hours on the orders, 2 decimals. Null when the report totals hide person figures.',
  })
  labor_hours!: string | null;
  @ApiProperty({ description: 'Estimated net value of all order lines.' })
  estimated_net!: string;
}

export class WorkshopKpiUnassignedOrderDto {
  @ApiProperty() id!: string;
  @ApiProperty() order_number!: string;
}

export class WorkshopKpiUnassignedMechanicDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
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
  @ApiProperty({
    description:
      'Site-local "now" (YYYY-MM-DDTHH:mm). On this date available hours count only the part of the workday that has passed, so before work starts today adds nothing. Approximation: the elapsed share of the start-to-end span scales net hours, breaks and leave are spread evenly.',
  })
  effective_at!: string;
  @ApiProperty() timezone!: string;
  @ApiProperty({ enum: ['mechanic', 'week', 'month'] }) groupBy!: string;
  @ApiPropertyOptional({ enum: ['range', 'week', 'month'] }) period?: string;
  @ApiProperty() unassigned_mechanic_count!: number;
  @ApiProperty({
    type: [WorkshopKpiUnassignedMechanicDto],
    description:
      'Productive employees without a site in their work schedule: their hours are missing from available hours.',
  })
  unassigned_mechanics!: WorkshopKpiUnassignedMechanicDto[];
  @ApiProperty({
    type: [WorkshopKpiUnassignedOrderDto],
    description:
      'Invoiced orders without a mechanic (mechanic grouping): shown as the "unassigned" row.',
  })
  unassigned_orders!: WorkshopKpiUnassignedOrderDto[];
}

export class WorkshopKpiOpenLaborEntryDto {
  @ApiProperty() id!: string;
  @ApiProperty() period!: string;
  @ApiProperty() mechanic_id!: string;
  @ApiProperty({ type: String, nullable: true }) mechanic_name!: string | null;
  @ApiProperty({ format: 'date-time' }) started_at!: string;
  @ApiProperty() task_title!: string;
  @ApiProperty() workshop_order_id!: string;
  @ApiProperty() order_number!: string;
}

export class WorkshopKpiReportResponseDto {
  @ApiProperty({ type: [WorkshopKpiReportRowDto] })
  data!: WorkshopKpiReportRowDto[];
  @ApiProperty({ type: WorkshopKpiReportMetaDto })
  meta!: WorkshopKpiReportMetaDto;
  @ApiProperty({ type: WorkshopKpiReportRowDto })
  totals!: WorkshopKpiReportRowDto;
  @ApiPropertyOptional({
    type: WorkshopKpiPartsTurnoverDto,
    description: 'Omitted without stock.cost.read',
  })
  parts_turnover?: WorkshopKpiPartsTurnoverDto;
  @ApiProperty({ type: WorkshopKpiThroughputDto })
  throughput!: WorkshopKpiThroughputDto;
  @ApiProperty({
    type: [WorkshopKpiOpenLaborEntryDto],
    description:
      'Labor entries without end that started before the range end, including entries started before `from`.',
  })
  open_labor_entries!: WorkshopKpiOpenLaborEntryDto[];
  @ApiProperty({
    type: WorkshopKpiUnbilledWorkDto,
    description:
      'Completed, not yet invoiced orders of the site up to the end of the range.',
  })
  unbilled_work!: WorkshopKpiUnbilledWorkDto;
}
