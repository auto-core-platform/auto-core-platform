import { ApiPropertyOptional } from '@nestjs/swagger';
import { WorkshopIntakeChannel } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  Matches,
  ValidateNested,
} from 'class-validator';
import { EstimateSignatureInputDto } from './estimate-signature-request.dto.js';

export class SendWorkshopEstimateVersionDto {
  /**
   * Also email the estimate link to the customer. The customer must be confirmed for order communication and have
   * an email address. Leave it off for an advisor-recorded send.
   */
  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  notifyCustomerByEmail?: boolean;

  /**
   * Gross total the sender saw (AUT-3874). When the lines total differently at send time, nothing is sent
   * (409 `ESTIMATE_TOTAL_CHANGED`).
   */
  @ApiPropertyOptional({ example: '300.00' })
  @IsOptional()
  @IsString()
  @Matches(/^-?\d{1,10}(\.\d{1,2})?$/)
  expectedTotalGross?: string;

  /**
   * Send the estimate to autosign for the customer's signature (ADR-0049 §3.2). The send channel is then
   * `AUTOSIGN`. Not combinable with `notifyCustomerByEmail: true` (400 `ESTIMATE_SEND_CHANNEL_CONFLICT`).
   */
  @ApiPropertyOptional({ type: EstimateSignatureInputDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => EstimateSignatureInputDto)
  signature?: EstimateSignatureInputDto;

  /**
   * Answer to "was the customer in the shop for this order?" (AUT-3885), asked once per order for a private customer.
   * `REMOTE_ONLY` keeps the online order button off until the car is checked in. Stored only while still unanswered.
   */
  @ApiPropertyOptional({
    enum: WorkshopIntakeChannel,
    enumName: 'WorkshopIntakeChannel',
  })
  @IsOptional()
  @IsEnum(WorkshopIntakeChannel)
  intakeChannel?: WorkshopIntakeChannel;
}
