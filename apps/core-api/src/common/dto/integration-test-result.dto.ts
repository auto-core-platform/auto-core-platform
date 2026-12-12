import { ApiProperty } from '@nestjs/swagger';

export const INTEGRATION_TEST_STATUSES = [
  'ok',
  'not_configured',
  'error',
] as const;
export type IntegrationTestStatus = (typeof INTEGRATION_TEST_STATUSES)[number];

/** Outcome of one "test connection" probe. Never carries credentials or provider error text. */
export class IntegrationTestResultDto {
  @ApiProperty({ enum: INTEGRATION_TEST_STATUSES })
  status!: IntegrationTestStatus;

  @ApiProperty({
    description:
      'Stable machine code for the outcome (e.g. ok, not_configured, provider_rejected).',
    example: 'ok',
  })
  code!: string;

  @ApiProperty()
  checkedAt!: Date;
}
