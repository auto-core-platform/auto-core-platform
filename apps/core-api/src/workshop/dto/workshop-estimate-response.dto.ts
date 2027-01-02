import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsString, IsUUID } from 'class-validator';
import {
  EstimateApprovalChannel,
  EstimateApprovalDecision,
  EstimateCustomerReaction,
  EstimateDeclineReason,
  EstimateNotificationChannel,
  WorkshopEstimateStatus,
  WorkshopLineItemType,
} from '@prisma/client';

export class WorkshopEstimateCustomerSendBlockerDto {
  @ApiProperty({ enum: ['ZERO_UNIT_PRICE', 'CLAIMED_FITMENT'] })
  @IsIn(['ZERO_UNIT_PRICE', 'CLAIMED_FITMENT'])
  code!: 'ZERO_UNIT_PRICE' | 'CLAIMED_FITMENT';

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  source_line_id!: string;

  @ApiProperty()
  @IsString()
  item_no!: string;

  @ApiProperty()
  @IsString()
  description!: string;
}

export class WorkshopEstimateOverrunWarningDto {
  @ApiProperty()
  total_over_threshold!: boolean;

  @ApiProperty()
  new_work_lines!: boolean;

  @ApiProperty()
  approved_total_gross!: string;

  @ApiProperty()
  current_total_gross!: string;

  @ApiProperty()
  threshold_pct!: string;

  @ApiProperty()
  new_line_count!: number;

  /** When the overrun was first seen against the approved baseline (AUT-355). */
  @ApiProperty({ type: String, format: 'date-time' })
  detected_at!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  notified_at!: string | null;

  @ApiProperty({ enum: EstimateNotificationChannel, nullable: true })
  notified_channel!: EstimateNotificationChannel | null;

  @ApiProperty({ type: String, nullable: true })
  notified_amount_gross!: string | null;

  @ApiProperty({ enum: EstimateCustomerReaction, nullable: true })
  customer_reaction!: EstimateCustomerReaction | null;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;

  /** True until the advisor has informed the customer about this overrun. */
  @ApiProperty()
  requires_customer_notice!: boolean;
}

/** A decision on a version, without IP address or user agent (AUT-355). */
export class WorkshopEstimateApprovalDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: EstimateApprovalChannel })
  channel!: EstimateApprovalChannel;

  @ApiProperty({ enum: EstimateApprovalDecision })
  decision!: EstimateApprovalDecision;

  @ApiProperty({ type: String, format: 'date-time' })
  decided_at!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Gross amount quoted with the decision.',
  })
  amount_quoted_gross!: string | null;

  @ApiProperty({ enum: EstimateCustomerReaction, nullable: true })
  customer_reaction!: EstimateCustomerReaction | null;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The user who recorded an advisor decision. Null for a customer link decision.',
  })
  recorded_by_user_id!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Name of the user who recorded an advisor decision (AUT-3895).',
  })
  recorded_by_name!: string | null;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description:
      'When the decision was stored. Differs from decided_at when it was entered later.',
  })
  recorded_at!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Name the customer entered on the link, the signature or at the counter.',
  })
  customer_name!: string | null;

  @ApiProperty({
    description:
      'Agreed by phone or in person on a version that was never sent (AUT-4737).',
  })
  without_send!: boolean;

  @ApiProperty({
    enum: EstimateDeclineReason,
    enumName: 'EstimateDeclineReason',
    nullable: true,
    description: 'Why the customer declined on the link, if they said so.',
  })
  decline_reason!: EstimateDeclineReason | null;

  @ApiProperty({ type: String, nullable: true })
  decline_comment!: string | null;
}

/** A question the customer asked on the approval link; its text is also the advisor's task (AUT-3887). */
export class WorkshopEstimateCustomerQuestionDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  text!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  asked_at!: string;
}

/** AUT-4239: a private customer's remote order, with its withdrawal period. */
export class WorkshopEstimateDistanceContractDto {
  @ApiProperty({
    description:
      'The customer asked to start before the withdrawal period ends. Without it work starts only after it.',
  })
  early_start_requested!: boolean;

  @ApiProperty({
    format: 'date-time',
    description: 'First instant after the withdrawal period.',
  })
  withdrawal_ends_at!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  withdrawn_at!: string | null;
}

/** A decision that staff withdrew (AUT-3892). It stays in the history of the version. */
export class WorkshopEstimateRevokedApprovalDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: EstimateApprovalChannel })
  channel!: EstimateApprovalChannel;

  @ApiProperty({ enum: EstimateApprovalDecision })
  decision!: EstimateApprovalDecision;

  @ApiProperty({ type: String, format: 'date-time' })
  decided_at!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  revoked_at!: string;

  @ApiProperty({ type: String, nullable: true })
  revoked_by_name!: string | null;

  @ApiProperty()
  revoke_reason!: string;

  @ApiProperty()
  revoked_by_customer!: boolean;
}

export class WorkshopEstimateSentChangeDto {
  @ApiProperty({
    type: String,
    description:
      'Gross total of the order now, priced like the sent version. Can equal the sent total when only lines changed.',
  })
  current_total_gross!: string;
}

export class WorkshopEstimateVersionSummaryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  version!: number;

  @ApiProperty({ enum: WorkshopEstimateStatus })
  status!: WorkshopEstimateStatus;

  @ApiProperty({ type: String, nullable: true })
  sent_at!: string | null;

  @ApiProperty({
    enum: ['EMAIL', 'IN_PERSON', 'AUTOSIGN'],
    nullable: true,
    description: 'How the version reached the customer; null while a draft.',
  })
  sent_channel!: 'EMAIL' | 'IN_PERSON' | 'AUTOSIGN' | null;

  @ApiProperty({ type: String, nullable: true })
  valid_from!: string | null;

  @ApiProperty({ type: String, nullable: true })
  valid_until!: string | null;

  @ApiProperty({ type: String, nullable: true })
  total_net!: string | null;

  @ApiProperty({ type: String, nullable: true })
  total_tax!: string | null;

  @ApiProperty({ type: String, nullable: true })
  total_gross!: string | null;

  @ApiProperty({
    type: String,
    required: false,
    nullable: true,
    description: 'Gross of the approved part when tasks were declined.',
  })
  approved_total_gross!: string | null;

  @ApiProperty({ type: String, nullable: true })
  snapshot_sha256!: string | null;

  @ApiProperty({ type: String, nullable: true })
  legal_text_version!: string | null;

  @ApiProperty({ type: String, nullable: true })
  retain_until!: string | null;

  @ApiProperty()
  legal_hold!: boolean;

  /** Set when the archive for this version exists. Null while no PDF has been rendered. */
  @ApiProperty({ type: String, nullable: true })
  pdf_generated_at!: string | null;

  /** Safe message of the last failed PDF render (no internal detail). Null when the last attempt succeeded or none ran. */
  @ApiProperty({ type: String, nullable: true })
  pdf_generation_error!: string | null;

  @ApiProperty({ type: WorkshopEstimateApprovalDto, nullable: true })
  approval!: WorkshopEstimateApprovalDto | null;

  @ApiProperty({ type: [WorkshopEstimateCustomerQuestionDto] })
  customer_questions!: WorkshopEstimateCustomerQuestionDto[];

  @ApiProperty({
    type: [WorkshopEstimateRevokedApprovalDto],
    description: 'Withdrawn decisions, newest first.',
  })
  revoked_approvals!: WorkshopEstimateRevokedApprovalDto[];
  @ApiPropertyOptional({
    type: WorkshopEstimateDistanceContractDto,
    nullable: true,
    description: 'AUT-4239: set after a remote order with withdrawal right.',
  })
  distance_contract?: WorkshopEstimateDistanceContractDto | null;
  /** AUT-3878: only on the sent version waiting for the customer, when the order no longer matches it. */
  @ApiPropertyOptional({ type: WorkshopEstimateSentChangeDto, nullable: true })
  changed_since_send?: WorkshopEstimateSentChangeDto | null;
}

export class WorkshopEstimateResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  workshop_order_id!: string;

  @ApiProperty()
  estimate_number!: string;

  @ApiProperty()
  year!: number;

  @ApiProperty({ type: String })
  created_at!: string;

  @ApiProperty({ type: [WorkshopEstimateVersionSummaryDto] })
  versions!: WorkshopEstimateVersionSummaryDto[];

  @ApiProperty({ type: WorkshopEstimateOverrunWarningDto, nullable: true })
  overrun_warning!: WorkshopEstimateOverrunWarningDto | null;

  @ApiProperty({
    description:
      'False until CUSTOMER_ESTIMATE_SEND_ENABLED is on (legal copy approval pending). Sending is refused with 503 while false.',
  })
  send_enabled!: boolean;

  @ApiProperty({
    description:
      'The send dialog must ask whether the customer was in the shop: private recipient, car never in the shop, not answered yet (AUT-3885).',
  })
  intake_question_required!: boolean;

  @ApiProperty({
    description:
      'AUT-3885: a private customer who was never in the shop, so no signing link may be created.',
  })
  remote_link_blocked!: boolean;

  @ApiProperty({
    description:
      'AUT-4239: withdrawal texts exist for the country of the site, so a private customer who was never in the shop can order online by an emailed link.',
  })
  remote_link_order_possible!: boolean;

  @ApiProperty({ type: String })
  overrun_threshold_pct!: string;

  @ApiProperty({
    type: String,
    description:
      'Gross total of the order lines as they are now, i.e. what sending the draft or a new version would freeze (AUT-3874).',
  })
  live_total_gross!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Gross total of the order now, priced like the approved version. Null while no version is approved.',
  })
  current_total_gross!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Deviation of the current gross total from the approved gross total in percent, one decimal. Null while no version is approved.',
  })
  deviation_pct!: string | null;

  @ApiProperty({
    description:
      'Same rule as the estimates list: above approved x (1 + threshold) and the customer was not told the current total.',
  })
  deviates!: boolean;

  @ApiProperty({
    type: [WorkshopEstimateCustomerSendBlockerDto],
    description:
      'Lines that block customer send until an advisor resolves zero price or claimed fitment.',
  })
  customer_send_blockers!: WorkshopEstimateCustomerSendBlockerDto[];
}

export class WorkshopEstimateListResponseDto {
  @ApiProperty({ type: [WorkshopEstimateResponseDto] })
  data!: WorkshopEstimateResponseDto[];
}

export class WorkshopEstimateDocumentDto {
  @ApiProperty({ enum: ['WORKSHOP_ESTIMATE'] })
  kind!: 'WORKSHOP_ESTIMATE';

  @ApiProperty()
  title!: string;

  @ApiProperty()
  estimate_number!: string;

  @ApiProperty()
  version!: number;

  @ApiProperty()
  issued_at!: string;

  @ApiProperty()
  valid_from!: string;

  @ApiProperty()
  valid_until!: string;

  @ApiProperty()
  validity_days!: number;

  @ApiProperty({ enum: [true] })
  non_binding!: true;

  @ApiProperty()
  free_of_charge!: boolean;

  @ApiProperty({ enum: ['GROSS', 'NET_WITH_VAT'] })
  price_display!: 'GROSS' | 'NET_WITH_VAT';
}

export class WorkshopEstimateLineDto {
  @ApiProperty()
  source_line_id!: string;

  @ApiProperty({ enum: WorkshopLineItemType })
  type!: WorkshopLineItemType;

  @ApiProperty()
  item_no!: string;

  @ApiProperty()
  description!: string;

  @ApiProperty()
  quantity!: string;

  @ApiProperty()
  unit_price!: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  gross_unit_price?: string | null;

  @ApiProperty()
  tax_rate!: string;

  @ApiProperty()
  net!: string;

  @ApiProperty()
  tax!: string;

  @ApiProperty()
  gross!: string;
}

export class WorkshopEstimateTaxBucketDto {
  @ApiProperty()
  rate!: string;

  @ApiProperty()
  net!: string;

  @ApiProperty()
  tax!: string;

  @ApiProperty()
  gross!: string;
}

export class WorkshopEstimateTotalsDto {
  @ApiProperty()
  total_net!: string;

  @ApiProperty()
  total_tax!: string;

  @ApiProperty()
  total_gross!: string;

  @ApiPropertyOptional()
  rounding_amount?: string;

  @ApiProperty({ type: [WorkshopEstimateTaxBucketDto] })
  tax_breakdown!: WorkshopEstimateTaxBucketDto[];
}

export class WorkshopEstimateSnapshotDto {
  @ApiProperty()
  schema_version!: number;

  @ApiProperty({ type: WorkshopEstimateDocumentDto })
  document!: WorkshopEstimateDocumentDto;

  @ApiProperty({ type: 'object', additionalProperties: true })
  seller!: Record<string, string | null>;

  @ApiProperty({ type: 'object', additionalProperties: true })
  customer!: Record<string, string | null>;

  @ApiProperty({ type: 'object', additionalProperties: true })
  vehicle!: Record<string, string | number | null>;

  @ApiProperty({ type: 'object', additionalProperties: true })
  order!: Record<string, string | number>;

  @ApiProperty({ type: [WorkshopEstimateLineDto] })
  lines!: WorkshopEstimateLineDto[];

  @ApiProperty({ type: WorkshopEstimateTotalsDto })
  totals!: WorkshopEstimateTotalsDto;

  @ApiProperty({ type: 'object', additionalProperties: true })
  branding!: Record<string, unknown>;

  @ApiProperty({ type: 'object', additionalProperties: false })
  legal!: { text_version: string; text_sha256: string; paragraphs: string[] };
}

export class WorkshopEstimateDraftPreviewDto {
  @ApiProperty({ type: [WorkshopEstimateLineDto] })
  lines!: WorkshopEstimateLineDto[];

  @ApiProperty({ type: WorkshopEstimateTotalsDto })
  totals!: WorkshopEstimateTotalsDto;
}

export class WorkshopEstimateTaskChoiceDto {
  @ApiProperty({ description: 'Position of the task in the sent estimate.' })
  key!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty({
    description: 'The customer cannot decline the task on its own.',
  })
  mandatory!: boolean;

  @ApiProperty({ description: 'Declined in a partial approval.' })
  declined!: boolean;
}

export class WorkshopEstimateVersionDetailDto extends WorkshopEstimateVersionSummaryDto {
  @ApiProperty({
    type: [WorkshopEstimateTaskChoiceDto],
    description: 'Tasks of the sent version; empty for drafts.',
  })
  tasks!: WorkshopEstimateTaskChoiceDto[];

  @ApiProperty()
  estimate_id!: string;

  @ApiProperty()
  estimate_number!: string;

  @ApiProperty()
  workshop_order_id!: string;

  @ApiPropertyOptional({ type: WorkshopEstimateSnapshotDto, nullable: true })
  snapshot?: WorkshopEstimateSnapshotDto | null;

  @ApiPropertyOptional({
    type: WorkshopEstimateDraftPreviewDto,
    nullable: true,
  })
  draft_preview?: WorkshopEstimateDraftPreviewDto | null;
}
