import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  StaffTaskKind,
  StaffTaskPriority,
  StaffTaskResult,
  StaffTaskStatus,
  TenantMemberRole,
} from '@prisma/client';
import {
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { STAFF_TASK_LINK_TYPES } from './staff-task.links.js';
import { ASSIGNABLE_ROLES } from './staff-task.people.js';

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
export const STAFF_TASK_TEXT_MAX = 500;

export class StaffTaskLinkQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  customer_id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  vehicle_id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  workshop_order_id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  invoice_id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  sales_order_id?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  vehicle_sale_id?: string;
}

export class StaffTaskAssigneesQueryDto {
  @ApiPropertyOptional({
    description: 'List the people of the site of this task.',
  })
  @IsOptional()
  @IsUUID()
  task_id?: string;
}

export class AssignStaffTaskDto {
  @ApiPropertyOptional({ description: 'Give the task to this member.' })
  @IsOptional()
  @IsUUID()
  assignee_member_id?: string;

  @ApiPropertyOptional({
    enum: ASSIGNABLE_ROLES,
    description: 'Give the task to a role at the site.',
  })
  @IsOptional()
  @IsIn(ASSIGNABLE_ROLES)
  assignee_role?: TenantMemberRole;
}

export class CreateStaffTaskDto extends StaffTaskLinkQueryDto {
  @ApiPropertyOptional({ enum: StaffTaskKind })
  @IsOptional()
  @IsEnum(StaffTaskKind)
  kind?: StaffTaskKind;

  @ApiPropertyOptional({ enum: StaffTaskPriority })
  @IsOptional()
  @IsEnum(StaffTaskPriority)
  priority?: StaffTaskPriority;

  @ApiProperty({ maxLength: STAFF_TASK_TEXT_MAX })
  @IsString()
  @IsNotEmpty()
  @MaxLength(STAFF_TASK_TEXT_MAX)
  text!: string;

  @ApiProperty({ example: '2026-05-04' })
  @Matches(DAY_PATTERN)
  due_on!: string;

  @ApiPropertyOptional({ example: '15:00' })
  @IsOptional()
  @Matches(TIME_PATTERN)
  due_time?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  assignee_member_id?: string;

  @ApiPropertyOptional({ enum: ASSIGNABLE_ROLES })
  @IsOptional()
  @IsIn(ASSIGNABLE_ROLES)
  assignee_role?: TenantMemberRole;
}

export class StaffTaskResultDto {
  @ApiProperty({ enum: StaffTaskResult })
  @IsEnum(StaffTaskResult)
  result!: StaffTaskResult;

  @ApiPropertyOptional({ description: 'New day, required for NOT_REACHED.' })
  @IsOptional()
  @Matches(DAY_PATTERN)
  due_on?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Matches(TIME_PATTERN)
  due_time?: string;
}

export class StaffTaskLinkDto {
  @ApiProperty({ enum: STAFF_TASK_LINK_TYPES })
  type!: (typeof STAFF_TASK_LINK_TYPES)[number];

  @ApiProperty()
  id!: string;

  @ApiProperty()
  label!: string;
}

export class StaffTaskResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: StaffTaskKind })
  kind!: StaffTaskKind;

  @ApiProperty({ enum: StaffTaskPriority })
  priority!: StaffTaskPriority;

  @ApiProperty({ enum: StaffTaskStatus })
  status!: StaffTaskStatus;

  @ApiProperty()
  text!: string;

  @ApiProperty({ example: '2026-05-04' })
  due_on!: string;

  @ApiProperty({ type: String, nullable: true })
  due_time!: string | null;

  @ApiProperty({ enum: ['OVERDUE', 'TODAY', 'LATER'] })
  bucket!: 'OVERDUE' | 'TODAY' | 'LATER';

  @ApiProperty({ type: String, nullable: true })
  assignee_member_id!: string | null;

  @ApiProperty({ type: String, nullable: true })
  assignee_name!: string | null;

  @ApiProperty({ enum: TenantMemberRole, nullable: true })
  assignee_role!: TenantMemberRole | null;

  @ApiProperty({
    description: 'The caller can take this untaken task of their role.',
  })
  can_take!: boolean;

  @ApiProperty({ description: 'The caller can record a result.' })
  can_work!: boolean;

  @ApiProperty({ description: 'The caller can give the task to someone else.' })
  can_reassign!: boolean;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Name of the site of the task, if it is not the active one.',
  })
  other_site_name!: string | null;

  @ApiProperty({ type: [StaffTaskLinkDto] })
  links!: StaffTaskLinkDto[];

  @ApiProperty({ description: 'Linked records the caller may not see.' })
  hidden_links!: number;

  @ApiProperty({ type: String, nullable: true })
  phone!: string | null;

  @ApiProperty()
  call_attempts!: number;

  @ApiProperty({ enum: StaffTaskResult, nullable: true })
  result!: StaffTaskResult | null;

  @ApiProperty({
    description: 'The assignment notice has not been seen by the caller.',
  })
  is_new!: boolean;

  @ApiProperty({ enum: ['LEFT', 'ABSENT'], nullable: true })
  away_reason!: 'LEFT' | 'ABSENT' | null;
}

export class StaffTaskFollowUpDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: ['GEWAEHRLEISTUNG_SALE', 'ESTIMATE_VERSION'] })
  subject_type!: 'GEWAEHRLEISTUNG_SALE' | 'ESTIMATE_VERSION';

  @ApiProperty()
  follow_up_on!: string;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;

  @ApiProperty({ enum: ['OVERDUE', 'TODAY', 'LATER'] })
  bucket!: 'OVERDUE' | 'TODAY' | 'LATER';

  @ApiProperty({ type: StaffTaskLinkDto, nullable: true })
  link!: StaffTaskLinkDto | null;
}

export class StaffTaskCashItemDto {
  @ApiProperty({ description: 'The closing.' })
  id!: string;

  @ApiProperty({ enum: ['SECOND_PERSON', 'TERMINAL_DIFFERENCE'] })
  kind!: 'SECOND_PERSON' | 'TERMINAL_DIFFERENCE';

  @ApiProperty()
  register_name!: string;

  @ApiProperty()
  closing_number!: number;

  @ApiProperty({ description: 'The difference in EUR, signed.' })
  amount!: string;
}

export class StaffTaskBillHoldDto {
  @ApiProperty({ description: 'The supplier bill.' })
  id!: string;

  @ApiProperty()
  bill_number!: string;

  @ApiProperty()
  vendor_name!: string;

  @ApiProperty({ example: '800.00' })
  open_amount!: string;

  @ApiProperty({ example: '2027-01-31', description: 'Last day of the mark.' })
  held_until!: string;
}

export class MyStaffTasksResponseDto {
  @ApiProperty({ type: [StaffTaskResponseDto] })
  tasks!: StaffTaskResponseDto[];

  @ApiProperty({ type: [StaffTaskFollowUpDto] })
  follow_ups!: StaffTaskFollowUpDto[];

  @ApiProperty({
    type: [StaffTaskResponseDto],
    description: 'Managers only: open tasks of people who left or are absent.',
  })
  for_reassignment!: StaffTaskResponseDto[];

  @ApiProperty({
    type: [StaffTaskCashItemDto],
    description: 'Open points of closed register days (AUT-4491).',
  })
  cash_items!: StaffTaskCashItemDto[];

  @ApiProperty({
    type: [StaffTaskBillHoldDto],
    description: 'Supplier bills whose "do not pay" mark ran out (AUT-4911).',
  })
  bill_holds!: StaffTaskBillHoldDto[];
}

export class StaffTaskListResponseDto {
  @ApiProperty({ type: [StaffTaskResponseDto] })
  data!: StaffTaskResponseDto[];
}

export class StaffTaskAssigneeDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ enum: TenantMemberRole })
  role!: TenantMemberRole;
}

export class StaffTaskAssigneesResponseDto {
  @ApiProperty({ type: [StaffTaskAssigneeDto] })
  members!: StaffTaskAssigneeDto[];

  @ApiProperty({ enum: TenantMemberRole, isArray: true })
  roles!: TenantMemberRole[];

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The member id of the caller.',
  })
  me!: string | null;
}

export class StaffTaskNoticeResponseDto {
  @ApiProperty()
  unread!: number;
}
