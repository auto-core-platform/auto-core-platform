import { ApiProperty } from '@nestjs/swagger';
import { WorkshopEstimateStatus } from '@prisma/client';
import {
  ESTIMATE_FOLLOW_UP_CALL_BLOCK_REASONS,
  type EstimateFollowUpCallBlockReason,
} from '../workshop-estimate-follow-up-call.js';
import {
  PHONE_CONTACT_STATES,
  type PhoneContactState,
} from '../../customer-consent/phone-call-permission.js';
import {
  ApiFurtherPhones,
  type CustomerPhoneNumberDto,
} from '../../customer/dto/customer-phone-number.dto.js';
import { FollowUpEntryResponseDto } from '../../follow-up/follow-up.dto.js';

/** Row fields that come from the version itself; contact and follow-up are attached per page. */
export type WorkshopEstimateListBaseRow = Omit<
  WorkshopEstimateListRowDto,
  | 'customer_phone'
  | 'further_phones'
  | 'phone_consent_allowed'
  | 'phone_contact'
  | 'requested_by_customer'
  | 'follow_up_call_block_reason'
  | 'follow_up'
  | 'customer_questions'
>;

export class WorkshopEstimateListRowDto {
  /** The estimate version; the id of `GET /workshop/estimates/:versionId`. */
  @ApiProperty({ format: 'uuid' })
  version_id!: string;

  @ApiProperty()
  estimate_number!: string;

  @ApiProperty()
  version!: number;

  /** Effective status: a SENT version past its validity shows as EXPIRED. */
  @ApiProperty({
    enum: WorkshopEstimateStatus,
    enumName: 'WorkshopEstimateStatus',
  })
  status!: WorkshopEstimateStatus;

  @ApiProperty({ format: 'uuid' })
  order_id!: string;

  @ApiProperty()
  order_number!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  customer_id!: string | null;

  /** Company name, otherwise first and last name; null when the order has no customer. */
  @ApiProperty({ type: String, nullable: true })
  customer_name!: string | null;

  @ApiProperty({ type: String, nullable: true })
  vehicle_plate!: string | null;

  /** When the version was created ("angelegt am"). */
  @ApiProperty({ type: String, format: 'date-time' })
  created_at!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  sent_at!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  valid_until!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  decided_at!: string | null;

  /** Decimal as a string with two places. */
  @ApiProperty({ type: String, nullable: true })
  total_gross!: string | null;

  /** Gross total of the order now; only for an approved estimate, else null (AUT-1928). */
  @ApiProperty({ type: String, nullable: true })
  current_total_gross!: string | null;

  /** Order total against the approved total in percent, one decimal; only for an approved estimate. */
  @ApiProperty({ type: String, nullable: true })
  deviation_pct!: string | null;

  /** True when the order is over the overrun threshold and the customer was not told the current total. */
  @ApiProperty()
  deviates!: boolean;

  /** True for a sent estimate whose order changed after it was sent (AUT-3878). */
  @ApiProperty()
  changed_since_send!: boolean;

  /** Gross total of the order now; only for a draft, whose own total is not fixed until it is sent (AUT-1933). */
  @ApiProperty({ type: String, nullable: true })
  draft_preview_total_gross!: string | null;

  /** Number of estimate lines of a draft; 0 is an empty draft. Null for any other status. */
  @ApiProperty({ type: Number, nullable: true })
  draft_line_count!: number | null;

  /** Phone of the customer of the order (AUT-1929); null without customer or number. */
  @ApiProperty({ type: String, nullable: true })
  customer_phone!: string | null;

  @ApiFurtherPhones()
  further_phones?: CustomerPhoneNumberDto[];

  /**
   * False when a call for the follow-up purpose is not allowed (customer blocked, or "unknown" for an estimate the customer
   * did not ask for): the list warns before anyone calls. "Unknown" is allowed for KVA_FOLLOW_UP only (AUT-2539).
   */
  @ApiProperty()
  phone_consent_allowed!: boolean;

  /** Contact state of the customer; the "do not call" badge shows for BLOCKED only, "unknown" shows nothing (AUT-2534). */
  @ApiProperty({ enum: PHONE_CONTACT_STATES, enumName: 'PhoneContactState' })
  phone_contact!: PhoneContactState;

  /** AUT-2539: the customer asked for this estimate; false means no follow-up call is possible. */
  @ApiProperty()
  requested_by_customer!: boolean;

  /** AUT-2539: why the follow-up call button is disabled; null while the call is allowed. */
  @ApiProperty({
    enum: ESTIMATE_FOLLOW_UP_CALL_BLOCK_REASONS,
    enumName: 'EstimateFollowUpCallBlockReason',
    nullable: true,
  })
  follow_up_call_block_reason!: EstimateFollowUpCallBlockReason | null;

  /** Current follow-up entry (who, when, result, note); null while nobody has followed up. */
  @ApiProperty({ type: FollowUpEntryResponseDto, nullable: true })
  follow_up!: FollowUpEntryResponseDto | null;

  /** AUT-3887: questions the customer asked on the approval link of this version, oldest first. */
  @ApiProperty({ type: [String] })
  customer_questions!: string[];
}

export class WorkshopEstimateListPageMetaDto {
  @ApiProperty()
  page_size!: number;

  @ApiProperty({ type: String, nullable: true })
  next_cursor!: string | null;
}

export class WorkshopEstimateListPageResponseDto {
  @ApiProperty({ type: [WorkshopEstimateListRowDto] })
  data!: WorkshopEstimateListRowDto[];

  @ApiProperty({ type: WorkshopEstimateListPageMetaDto })
  meta!: WorkshopEstimateListPageMetaDto;
}
