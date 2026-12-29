import { EmployeeRole } from '@prisma/client';
import { ApiProperty, ApiPropertyOptional, PickType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';

export const DASHBOARD_WIDGET_LIMIT = 30;
export const DASHBOARD_WIDGET_DISPLAY_TYPES = [
  'list',
  'donut',
  'metric',
] as const;
export const DASHBOARD_WIDGET_METRIC_CALCULATIONS = ['count', 'sum'] as const;

export type DashboardWidgetDisplayType =
  (typeof DASHBOARD_WIDGET_DISPLAY_TYPES)[number];
export type DashboardWidgetMetricCalculation =
  (typeof DASHBOARD_WIDGET_METRIC_CALCULATIONS)[number];

class DashboardWidgetFieldsDto {
  @ApiProperty({ example: 'Offene Aufträge' })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @ApiProperty({ example: 'workshop-orders' })
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  sourceKey!: string;

  @ApiProperty({ example: 'Werkstattaufträge' })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  sourceLabel!: string;

  @ApiProperty({ example: '/workshop/orders?filter_status=OPEN' })
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  href!: string;

  @ApiProperty({ enum: DASHBOARD_WIDGET_DISPLAY_TYPES })
  @IsIn(DASHBOARD_WIDGET_DISPLAY_TYPES)
  displayType!: DashboardWidgetDisplayType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  groupByField?: string;

  @ApiPropertyOptional({ enum: DASHBOARD_WIDGET_METRIC_CALCULATIONS })
  @IsOptional()
  @IsIn(DASHBOARD_WIDGET_METRIC_CALCULATIONS)
  metricCalculation?: DashboardWidgetMetricCalculation;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  metricField?: string;
}

export class CreateDashboardWidgetDto extends DashboardWidgetFieldsDto {
  @ApiProperty({
    description:
      'Client-generated id; creating the same id again returns the existing widget.',
  })
  @IsUUID()
  id!: string;

  @ApiPropertyOptional({
    description:
      'Original creation time (ISO 8601, in the past); keeps the slot of a restored widget.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  createdAt?: string;
}

export class UpdateDashboardWidgetDto extends PickType(
  DashboardWidgetFieldsDto,
  [
    'name',
    'displayType',
    'groupByField',
    'metricCalculation',
    'metricField',
  ] as const,
) {}

export class SwapDashboardWidgetsDto {
  @ApiProperty()
  @IsUUID()
  firstId!: string;

  @ApiProperty()
  @IsUUID()
  secondId!: string;
}

export class ImportDashboardWidgetItemDto extends DashboardWidgetFieldsDto {
  @ApiPropertyOptional({ description: 'Original creation time (ISO 8601).' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  createdAt?: string;
}

export class ImportDashboardWidgetsDto {
  @ApiProperty({
    type: [ImportDashboardWidgetItemDto],
    maxItems: DASHBOARD_WIDGET_LIMIT,
  })
  @IsArray()
  @ArrayMaxSize(DASHBOARD_WIDGET_LIMIT)
  @ValidateNested({ each: true })
  @Type(() => ImportDashboardWidgetItemDto)
  widgets!: ImportDashboardWidgetItemDto[];
}

export class ReplaceDashboardWidgetsDto {
  @ApiProperty({
    type: [CreateDashboardWidgetDto],
    maxItems: DASHBOARD_WIDGET_LIMIT,
    description:
      "The caller's complete list afterwards, in display order; an empty list removes every widget.",
  })
  @IsArray()
  @ArrayMaxSize(DASHBOARD_WIDGET_LIMIT)
  @ValidateNested({ each: true })
  @Type(() => CreateDashboardWidgetDto)
  widgets!: CreateDashboardWidgetDto[];
}

export class OfferDashboardWidgetDefaultsDto {
  @ApiProperty({
    type: [ImportDashboardWidgetItemDto],
    maxItems: DASHBOARD_WIDGET_LIMIT,
    description:
      'Role templates in display order; an empty list only records the offer.',
  })
  @IsArray()
  @ArrayMaxSize(DASHBOARD_WIDGET_LIMIT)
  @ValidateNested({ each: true })
  @Type(() => ImportDashboardWidgetItemDto)
  widgets!: ImportDashboardWidgetItemDto[];
}

export class OfferDashboardWidgetDefaultsResponseDto {
  @ApiProperty({
    description: 'Templates created now; 0 when they were offered before.',
  })
  created!: number;
}

export class DashboardWidgetDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  sourceKey!: string;

  @ApiProperty()
  sourceLabel!: string;

  @ApiProperty()
  href!: string;

  @ApiProperty({ enum: DASHBOARD_WIDGET_DISPLAY_TYPES })
  displayType!: DashboardWidgetDisplayType;

  @ApiPropertyOptional()
  groupByField?: string;

  @ApiPropertyOptional({ enum: DASHBOARD_WIDGET_METRIC_CALCULATIONS })
  metricCalculation?: DashboardWidgetMetricCalculation;

  @ApiPropertyOptional()
  metricField?: string;

  @ApiProperty()
  createdAt!: string;
}

export class DashboardWidgetsListResponseDto {
  @ApiProperty({ type: [DashboardWidgetDto] })
  data!: DashboardWidgetDto[];

  @ApiProperty({
    description:
      'True once the role templates were offered to this user in this tenant (on any device).',
  })
  defaultsOffered!: boolean;

  @ApiPropertyOptional({
    enum: EmployeeRole,
    description:
      'Function of the active employee record linked to this user in this tenant; picks the role templates.',
  })
  employeeRole?: EmployeeRole;
}

export class ImportDashboardWidgetsResponseDto {
  @ApiProperty()
  imported!: number;

  @ApiProperty()
  skipped!: number;
}

/** The fixed dashboard cards a user may hide (AUT-2851). */
export const DASHBOARD_FIXED_CARDS = [
  'pickerl',
  'gewaehrleistung',
  'agedStock',
  'agentSupervision',
  'bookingRequests',
  'leaveRequests',
  'tyrePrepare',
  'workshopKpi',
  'revenue',
  'receivables',
  'workshopSites',
  'loanerOverdue',
] as const;

export class SetDashboardCardHiddenDto {
  @ApiProperty({ enum: DASHBOARD_FIXED_CARDS })
  @IsIn(DASHBOARD_FIXED_CARDS)
  card!: (typeof DASHBOARD_FIXED_CARDS)[number];

  @ApiProperty()
  @IsBoolean()
  hidden!: boolean;
}

export class DashboardHiddenCardsResponseDto {
  @ApiProperty({ type: [String], enum: DASHBOARD_FIXED_CARDS })
  hidden!: string[];
}
