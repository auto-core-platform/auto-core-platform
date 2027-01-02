import { WorkshopSafetyDefectDto } from './safety-defect.dto.js';
import {
  PAYER_SOURCES,
  type PayerSource,
} from '../../invoices/payer/order-payer.js';
export * from './workshop-order-nested-response.dto.js';

import { ApiProperty } from '@nestjs/swagger';
import { PlannerBayRequirementDto } from './workshop-planner.dto.js';
import { LegacyIdDto } from '../../common/dto/legacy-id.dto.js';
import {
  WorkshopAbortCharge,
  WorkshopCancelReason,
  WorkshopOrderPriority,
  WorkshopOrderPurpose,
  WorkshopOrderStatus,
  WorkshopApproverKind,
  CostBearer,
} from '@prisma/client';
import {
  WORKSHOP_ORDER_ESTIMATE_STATES,
  type WorkshopOrderEstimateState,
} from '../workshop-order-estimate-state.js';
import {
  WORKSHOP_ORDER_BLOCKER_KINDS,
  type WorkshopOrderBlockerKind,
} from '../workshop-order-blocker.js';
import { DryRunMetaDto } from '../../dry-run/dto/dry-run-response.dto.js';
import { WorkshopReadyEmailNoticeDto } from './workshop-ready-email-notice.dto.js';
import {
  WorkshopBillToCustomerDto,
  WorkshopCustomerSummaryDto,
  WorkshopInvoiceSummaryDto,
  WorkshopLaborSummaryDto,
  WorkshopOrderLoanerBookingSummaryDto,
  WorkshopTaskResponseDto,
  WorkshopVehicleSummaryDto,
} from './workshop-order-nested-response.dto.js';

export class WorkshopOrderBookingRequesterDto {
  @ApiProperty()
  name!: string;

  @ApiProperty({ type: String, nullable: true })
  phone!: string | null;
}

export class WorkshopOrderOnlineBookingRequestDto {
  @ApiProperty({ type: String, format: 'date-time' })
  receivedAt!: Date;

  @ApiProperty()
  appointmentTypeName!: string;

  @ApiProperty({ type: String, nullable: true })
  message!: string | null;

  @ApiProperty({ type: String, nullable: true })
  vehicleLabel!: string | null;

  @ApiProperty({
    type: () => WorkshopOrderBookingRequesterDto,
    nullable: true,
    description:
      'AUT-3778: name and number of the request when either differs from the order customer.',
  })
  requester!: WorkshopOrderBookingRequesterDto | null;
}

export class WorkshopOrderBlockerDto {
  @ApiProperty({ enum: WORKSHOP_ORDER_BLOCKER_KINDS })
  kind!: WorkshopOrderBlockerKind;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Null while the appointment is still ahead.',
  })
  since!: string | Date | null;

  @ApiProperty({ type: Number, required: false })
  count?: number;

  @ApiProperty({ type: Number, required: false })
  total?: number;
}

export class WorkshopApprovalLimitCheckDto {
  @ApiProperty()
  limit_cents!: number;

  @ApiProperty({ description: 'Gross amount the customer pays for the order.' })
  current_gross!: string;

  @ApiProperty()
  exceeded!: boolean;

  @ApiProperty({
    description:
      'The limit counts as approval: no cost estimate was sent and the order is within it.',
  })
  covers_approval!: boolean;

  @ApiProperty({
    enum: ['INTAKE', 'PAYER'],
    description: 'AUT-4588: PAYER for the limit of a recorded payer approval.',
  })
  source!: 'INTAKE' | 'PAYER';

  @ApiProperty({ description: 'Gross amount above the limit, "0.00" within.' })
  missing_gross!: string;
}

export class WorkshopCoreLineSettingsDto {
  @ApiProperty({ enum: ['AT', 'DE'] })
  country!: 'AT' | 'DE';

  @ApiProperty()
  coreValueAt!: boolean;

  @ApiProperty()
  flatRateFarmer!: boolean;
}

export class WorkshopOrderResponseDto extends DryRunMetaDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({
    type: () => PlannerBayRequirementDto,
    required: false,
    description:
      'Bay kind the appointment type of the order needs (AUT-4141); order detail only.',
  })
  bayRequirement?: PlannerBayRequirementDto;

  @ApiProperty()
  order_number!: string;

  @ApiProperty({
    type: Object,
    additionalProperties: true,
    required: false,
    description:
      'AUT-4283: values of the active custom fields; absent while custom fields are off and in lists.',
  })
  custom_fields?: Record<string, string | number | boolean>;

  @ApiProperty({ enum: WorkshopOrderStatus })
  status!: WorkshopOrderStatus;

  @ApiProperty({ enum: WorkshopOrderPurpose })
  purpose!: WorkshopOrderPurpose;

  @ApiProperty({
    enum: CostBearer,
    required: false,
    description: 'AUT-3911: who pays the new tasks of the order.',
  })
  default_cost_bearer?: CostBearer;

  @ApiProperty({
    enum: WORKSHOP_ORDER_ESTIMATE_STATES,
    required: false,
    nullable: true,
    description:
      'KVA state of the newest estimate version; set on list rows and the order detail (AUT-1927, AUT-2035).',
  })
  estimateState?: WorkshopOrderEstimateState | null;

  @ApiProperty({
    type: () => WorkshopOrderBlockerDto,
    required: false,
    nullable: true,
    description:
      'AUT-4022: what the order hangs on and since when; set on list rows, null for invoiced and cancelled orders.',
  })
  blocker?: WorkshopOrderBlockerDto | null;

  @ApiProperty({
    required: false,
    description:
      'List rows only: a manufacturer approval of this order is past its last valid day.',
  })
  warrantyApprovalExpired?: boolean;

  @ApiProperty({
    type: () => [WorkshopSafetyDefectDto],
    required: false,
    description:
      'AUT-3197: safety defects the customer is not yet recorded as informed of; set on list rows and the order detail.',
  })
  openSafetyDefects?: WorkshopSafetyDefectDto[];

  @ApiProperty({ type: String, required: false, nullable: true })
  customer_id?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  bill_to_customer_id?: string | null;

  @ApiProperty({
    enum: PAYER_SOURCES,
    required: false,
    description:
      'Only in the answer to a create: where the payer came from. Absent when a taken-over appointment keeps its payer.',
  })
  bill_to_source?: PayerSource;

  @ApiProperty()
  vehicle_id!: string;

  @ApiProperty({ type: Number, nullable: true })
  odometer!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  fuel_level!: number | null;

  @ApiProperty({ required: false })
  odometer_unreadable?: boolean;

  @ApiProperty({ required: false })
  fuel_level_unreadable?: boolean;

  @ApiProperty({ type: String, required: false, nullable: true })
  reported_issue?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  reportedIssue?: string | null;

  @ApiProperty({
    enum: WorkshopOrderPriority,
    enumName: 'WorkshopOrderPriority',
    required: false,
    nullable: true,
  })
  priority?: WorkshopOrderPriority | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  notes?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  workshop_note?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  pickup_promised_at?: string | Date | null;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description:
      'When the customer brings the car; null = start of the work (AUT-4622).',
  })
  bring_at?: string | Date | null;

  @ApiProperty({ type: Boolean, required: false })
  bring_at_manual?: boolean;

  @ApiProperty({ type: Boolean, required: false })
  customer_waits?: boolean;

  @ApiProperty({ type: Boolean, required: false })
  key_drop?: boolean;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description:
      'When the vehicle was handed to the customer; null = not handed over (AUT-2650).',
  })
  vehicle_handed_over_at?: string | Date | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    required: false,
    nullable: true,
    description: 'Set when started work was stopped (AUT-3202).',
  })
  aborted_at?: string | Date | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  abort_reason?: string | null;

  @ApiProperty({
    enum: WorkshopAbortCharge,
    required: false,
    nullable: true,
  })
  abort_charge?: WorkshopAbortCharge | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    required: false,
    nullable: true,
    description: 'Set while the customer has the car (AUT-4621).',
  })
  car_with_customer_since?: string | Date | null;

  @ApiProperty({
    type: Boolean,
    required: false,
    description: 'The car has left with the customer at least once (AUT-4621).',
  })
  has_car_visits?: boolean;

  @ApiProperty({ type: String, required: false, nullable: true })
  vehicle_handed_over_by?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  mechanic_id?: string | null;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description:
      'Assigned mechanic name; set on list rows and the order detail (AUT-2049, AUT-2035).',
  })
  mechanic_name?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  service_advisor_id?: string | null;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description:
      'Service advisor name (AUT-4906), null without one; absent when it was not loaded (create answer).',
  })
  service_advisor_name?: string | null;

  @ApiProperty({
    type: Boolean,
    required: false,
    nullable: true,
    description:
      'False once the service advisor has left; same presence as service_advisor_name.',
  })
  service_advisor_active?: boolean | null;

  @ApiProperty({
    enum: ['PLANNED', 'RETURN'],
    required: false,
    nullable: true,
    description:
      'Pick list rows only (AUT-4079): planned ahead, or staged parts that must go back to stock.',
  })
  pick_stage?: 'PLANNED' | 'RETURN' | null;

  @ApiProperty({
    enum: ['WAITING', 'DECLINED'],
    required: false,
    nullable: true,
    description:
      'Pick list rows and order detail (AUT-3875): the estimate is not approved yet, or was declined.',
  })
  pick_approval?: 'WAITING' | 'DECLINED' | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  scheduled_start_at?: string | Date | null;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description:
      'Start the customer last knew while a move of the appointment is not yet communicated; null when no case is open (AUT-2078).',
  })
  reschedule_notice_from_start_at?: string | Date | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  callback_phone?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  key_tag?: string | null;

  @ApiProperty({ type: Number, required: false, nullable: true })
  approval_limit_cents?: number | null;

  @ApiProperty({
    type: () => WorkshopApprovalLimitCheckDto,
    required: false,
    nullable: true,
    description:
      'AUT-3894: the order against the intake approval limit (order detail); null without a limit or once a cost estimate was approved.',
  })
  approvalLimitCheck?: WorkshopApprovalLimitCheckDto | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  staging_location_id?: string | null;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description: 'Code of the job tote (order detail).',
  })
  stagingToteCode?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  stagingLocationId?: string | null;

  @ApiProperty({
    type: () => WorkshopCustomerSummaryDto,
    required: false,
    nullable: true,
  })
  customer?: WorkshopCustomerSummaryDto | null;

  @ApiProperty({
    type: () => WorkshopBillToCustomerDto,
    required: false,
    nullable: true,
    description: 'Payer (Rechnungsempfänger) when different from the customer.',
  })
  bill_to_customer?: WorkshopBillToCustomerDto | null;

  @ApiProperty({
    enum: WorkshopApproverKind,
    required: false,
    description: 'AUT-4588: who approves the estimate.',
  })
  approver_kind?: WorkshopApproverKind;

  @ApiProperty({ type: String, required: false, nullable: true })
  approver_customer_id?: string | null;

  @ApiProperty({
    type: () => WorkshopBillToCustomerDto,
    required: false,
    nullable: true,
  })
  approver_customer?: WorkshopBillToCustomerDto | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  payer_order_number?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  payer_approval_number?: string | null;

  @ApiProperty({ type: Number, required: false, nullable: true })
  payer_approval_limit_cents?: number | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    required: false,
    nullable: true,
  })
  payer_approval_date?: Date | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  payer_approval_name?: string | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  payer_approval_document_name?: string | null;

  @ApiProperty({
    type: Boolean,
    required: false,
    description:
      'AUT-3915: the order came from an accepted appointment that can be put back.',
  })
  intakeUndoOffered?: boolean;

  @ApiProperty({
    type: Boolean,
    required: false,
    description: 'AUT-4028: the cancellation can be taken back.',
  })
  cancelReopenOffered?: boolean;

  @ApiProperty({ type: String, required: false, nullable: true })
  cancelled_at?: string | Date | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  cancelledByName?: string | null;

  @ApiProperty({
    enum: WorkshopCancelReason,
    required: false,
    nullable: true,
  })
  cancel_reason?: WorkshopCancelReason | null;

  @ApiProperty({ type: String, required: false, nullable: true })
  cancel_note?: string | null;

  @ApiProperty({ type: () => WorkshopVehicleSummaryDto })
  vehicle!: WorkshopVehicleSummaryDto;

  @ApiProperty({ type: [WorkshopTaskResponseDto] })
  tasks!: WorkshopTaskResponseDto[];

  @ApiProperty({
    required: false,
    nullable: true,
    type: () => WorkshopOrderOnlineBookingRequestDto,
    description:
      'AUT-1884: set when the order came from an accepted online booking request.',
  })
  onlineBookingRequest?: WorkshopOrderOnlineBookingRequestDto | null;

  @ApiProperty({
    type: [Number],
    required: false,
    description:
      'VAT rates a line of this order may carry, by the country of its site (order detail).',
  })
  allowedTaxRates?: number[];

  @ApiProperty({
    required: false,
    type: () => WorkshopCoreLineSettingsDto,
    description: 'AUT-644: which core and Altteil lines the order may offer.',
  })
  coreLineSettings?: WorkshopCoreLineSettingsDto;

  @ApiProperty({ required: false, type: () => WorkshopInvoiceSummaryDto })
  invoice?: WorkshopInvoiceSummaryDto | null;

  @ApiProperty({
    required: false,
    type: () => [WorkshopInvoiceSummaryDto],
    description:
      'All invoices of the order (AUT-640): one per cost bearer and payer. `invoice` is the deprecated customer invoice.',
  })
  invoices?: WorkshopInvoiceSummaryDto[];

  @ApiProperty({
    required: false,
    type: () => [String],
    description:
      'AUT-4049: lines already on an invoice of an earlier billing round; the next invoice leaves them out.',
  })
  billedLineItemIds?: string[];

  @ApiProperty({
    required: false,
    description:
      'AUT-4049: raised when a full credit note or a supplementary billing reopened the order.',
  })
  billing_round?: number;

  @ApiProperty({
    required: false,
    nullable: true,
    type: () => WorkshopOrderLoanerBookingSummaryDto,
  })
  loanerBooking?: WorkshopOrderLoanerBookingSummaryDto | null;

  @ApiProperty({
    required: false,
    description:
      'AUT-3996: set when the car of the order belongs to the loaner fleet.',
  })
  loanerVehicleId?: string;

  @ApiProperty({
    type: () => WorkshopLaborSummaryDto,
    required: false,
    description:
      'Labor margin and efficiency of the order detail (AUT-40). Null-safe: no cost rate or no hours yields null, not 0.',
  })
  labor_summary?: WorkshopLaborSummaryDto;

  @ApiProperty({
    type: () => [LegacyIdDto],
    required: false,
    description:
      'Order numbers of the system the order was imported from (AUT-631); empty for an order created in ACP. Order detail only.',
  })
  legacy_ids?: LegacyIdDto[];

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;

  @ApiProperty({
    type: () => WorkshopReadyEmailNoticeDto,
    required: false,
    nullable: true,
    description:
      'Ready-for-pickup email state when the order is COMPLETED (AUT-357). Null while the job is still open.',
  })
  ready_email_notice?: WorkshopReadyEmailNoticeDto | null;

  @ApiProperty({
    type: [String],
    required: false,
    description:
      'AUT-4624: customers whose current block was lifted for this order with a reason. Order detail only.',
  })
  block_exception_customer_ids?: string[];
}
