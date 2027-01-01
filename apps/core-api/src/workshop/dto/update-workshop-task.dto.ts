import { CostBearer, WorkshopTaskStatus } from '@prisma/client';
import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { SafetyDefectAnswerDto } from './safety-defect.dto.js';
import { WorkshopPriceDecisionDto } from './workshop-payer-prices.dto.js';
import { EXPECTED_TASK_NOTES_MAX_LENGTH } from '../workshop-task-notes-conflict.helpers.js';
import { CreditLimitReasonField } from './workshop-credit-limit.dto.js';

export class UpdateWorkshopTaskDto {
  @IsString()
  @IsNotEmpty()
  @IsOptional()
  title?: string;

  @IsEnum(WorkshopTaskStatus)
  @IsOptional()
  status?: WorkshopTaskStatus;

  @IsString()
  @IsOptional()
  mechanicNotes?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'The notes the edit started from (AUT-4382). When the stored notes differ from both this and mechanicNotes, nothing is saved: 409 WORKSHOP_TASK_NOTES_STALE. Omit to overwrite.',
  })
  @IsString()
  @IsOptional()
  @MaxLength(EXPECTED_TASK_NOTES_MAX_LENGTH)
  expectedMechanicNotes?: string | null;

  @ApiPropertyOptional({
    description:
      'AUT-3886: true makes the task mandatory on estimates sent from now on: the customer cannot decline it on its own.',
  })
  @IsBoolean()
  @IsOptional()
  isMandatory?: boolean;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    type: String,
    description:
      'AUT-4739: own mechanic of the task; null = the mechanic of the order. Needs workshop.board.assign. Running time of another mechanic is refused with 409 WORKSHOP_TASK_LABOR_RUNNING unless endOpenLabor is true.',
  })
  @IsUUID()
  @IsOptional()
  mechanicId?: string | null;

  @ApiPropertyOptional({
    enum: CostBearer,
    description:
      'Cost bearer of the task lines (AUT-640). Anything but CUSTOMER needs split invoicing.',
  })
  @IsEnum(CostBearer)
  @IsOptional()
  costBearer?: CostBearer;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    type: String,
    description: 'Warranty claim of the order this task belongs to.',
  })
  @IsUUID()
  @IsOptional()
  warrantyClaimId?: string | null;

  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    type: String,
    description:
      'AUT-4587: payer of the warranty or goodwill lines of this task; null = the proposal.',
  })
  @IsUUID()
  @IsOptional()
  payerCustomerId?: string | null;

  @ApiPropertyOptional({
    type: () => WorkshopPriceDecisionDto,
    description:
      'AUT-4749: with a changed cost bearer or payer: take over the new prices or keep the old ones. Without it, parts keep their price and labor follows the payer.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => WorkshopPriceDecisionDto)
  priceDecision?: WorkshopPriceDecisionDto;

  @ApiPropertyOptional({
    maxLength: 500,
    description:
      'AUT-2023: reason to complete the order although its estimate (KVA) was not approved by the customer.',
  })
  @IsString()
  @MaxLength(500)
  @IsOptional()
  estimateOverrideReason?: string;

  @ApiPropertyOptional({
    type: () => SafetyDefectAnswerDto,
    description:
      'AUT-3197: answer to "Kunde informiert?", required when this update completes an order with open safety defects.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => SafetyDefectAnswerDto)
  safetyDefectAnswer?: SafetyDefectAnswerDto;

  @ApiPropertyOptional({
    description:
      'AUT-2624: true sends the ready email to the confirmed customer address when this update completes the order, and is refused with READY_EMAIL_BLOCKED without one. Default false: no email without this explicit choice.',
  })
  @IsBoolean()
  @IsOptional()
  notifyCustomer?: boolean;

  @ApiPropertyOptional({
    description:
      'AUT-3185: true ends the time a mechanic still has running on this task in the same transaction. Without it, a status change away from IN_PROGRESS or a change of the mechanic (AUT-4739) is refused with 409 WORKSHOP_TASK_LABOR_RUNNING.',
  })
  @IsBoolean()
  @IsOptional()
  endOpenLabor?: boolean;

  @CreditLimitReasonField()
  creditLimitReason?: string;
}
