import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';

const REASON_MAX = 500;

/** AUT-4907: the optional reason on the office steps that release work above a credit limit. */
export const CreditLimitReasonField = () =>
  applyDecorators(
    ApiPropertyOptional({
      maxLength: REASON_MAX,
      description:
        'AUT-4907: reason to release work above the credit limit of the payer; it is logged.',
    }),
    IsString(),
    MaxLength(REASON_MAX),
    IsOptional(),
  );

export class ConfirmWorkshopCreditLimitDto {
  @ApiProperty({ maxLength: REASON_MAX })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : (value as unknown),
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(REASON_MAX)
  reason!: string;
}

export class WorkshopCreditExcessDto {
  @ApiProperty() payerId!: string;
  @ApiProperty() payerName!: string;
  @ApiProperty({ description: 'Gross, EUR' }) limit!: string;
  @ApiProperty({ description: 'Gross, EUR, without this order' })
  used!: string;
  @ApiProperty({ description: 'Gross, EUR, this order' })
  documentAmount!: string;
}

export class WorkshopCreditLimitCheckDto {
  @ApiProperty({
    type: [WorkshopCreditExcessDto],
    description: 'Payers above their limit whom nobody confirmed yet',
  })
  payers!: WorkshopCreditExcessDto[];
}
