import { CostBearer, WorkshopTaskStatus } from '@prisma/client';
import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

export class UpdateWorkshopTaskDto {
  @IsString()
  @IsOptional()
  title?: string;

  @IsEnum(WorkshopTaskStatus)
  @IsOptional()
  status?: WorkshopTaskStatus;

  @IsString()
  @IsOptional()
  mechanicNotes?: string;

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
    maxLength: 500,
    description:
      'AUT-2023: reason to complete the order although its estimate (KVA) was not approved by the customer.',
  })
  @IsString()
  @MaxLength(500)
  @IsOptional()
  estimateOverrideReason?: string;

  @ApiPropertyOptional({
    description:
      'AUT-2624: true sends the ready email to the confirmed customer address when this update completes the order, and is refused with READY_EMAIL_BLOCKED without one. Default false: no email without this explicit choice.',
  })
  @IsBoolean()
  @IsOptional()
  notifyCustomer?: boolean;
}
