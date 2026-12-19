import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsOptional, ValidateNested } from 'class-validator';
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
   * Send the estimate to autosign for the customer's signature (ADR-0049 §3.2). The send channel is then
   * `AUTOSIGN`. Not combinable with `notifyCustomerByEmail: true` (400 `ESTIMATE_SEND_CHANNEL_CONFLICT`).
   */
  @ApiPropertyOptional({ type: EstimateSignatureInputDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => EstimateSignatureInputDto)
  signature?: EstimateSignatureInputDto;
}
