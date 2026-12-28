import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';

/** AUT-3892: withdraw the recorded decision of an estimate version. */
export class RevokeWorkshopEstimateDecisionDto {
  @ApiProperty({
    description:
      'The decision that is withdrawn. A decision changed meanwhile is a conflict.',
  })
  @IsUUID()
  approval_id!: string;

  @ApiProperty({ minLength: 1, maxLength: 500 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason!: string;

  @ApiPropertyOptional({
    description:
      'The customer withdraws it. Required for an approval the customer gave over a link.',
  })
  @IsOptional()
  @IsBoolean()
  revoked_by_customer?: boolean;
}
