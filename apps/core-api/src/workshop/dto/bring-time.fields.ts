import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsISO8601, IsOptional } from 'class-validator';

/** AUT-4622: the bring-time part of booking and moving an appointment. */
export class BringTimeFieldsDto {
  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description:
      'When the customer brings the car (ISO 8601); null goes back to the site default.',
  })
  @IsOptional()
  @IsISO8601({ strict: true })
  bringAt?: string | null;

  @ApiPropertyOptional({
    description: 'The customer waits and comes at the start of the work.',
  })
  @IsOptional()
  @IsBoolean()
  customerWaits?: boolean;

  @ApiPropertyOptional({
    description: 'Key drop: the bring time may be outside the opening hours.',
  })
  @IsOptional()
  @IsBoolean()
  keyDrop?: boolean;

  @ApiPropertyOptional({
    description: 'Books a quarter hour that is already full.',
  })
  @IsOptional()
  @IsBoolean()
  allowBringOverLimit?: boolean;
}
