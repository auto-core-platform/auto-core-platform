import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsObject, IsOptional } from 'class-validator';

/** AUT-4526: the only field the collective-billing route writes. */
export class UpdateCustomerCollectiveBillingDto {
  @ApiProperty({
    description: 'Monthly collective invoice for counter sales.',
  })
  @IsBoolean()
  counter_collective_billing!: boolean;

  @ApiPropertyOptional({
    type: Object,
    additionalProperties: true,
    description:
      'The values the editor saw for the fields it changes. A field changed by someone else meanwhile refuses the save (CUSTOMER_FIELD_CONFLICT).',
  })
  @IsOptional()
  @IsObject()
  expected_values?: Record<string, unknown>;
}
