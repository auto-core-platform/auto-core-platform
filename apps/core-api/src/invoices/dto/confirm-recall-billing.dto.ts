import { IsBoolean, IsOptional } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

/** AUT-4590: body of the draft routes that take no order id. */
export class ConfirmRecallBillingDto {
  @ApiPropertyOptional({
    description:
      'Bill recall work to the customer although the manufacturer normally pays.',
  })
  @IsBoolean()
  @IsOptional()
  recallBillingConfirmed?: boolean;
}
