import {
  IsString,
  IsInt,
  IsOptional,
  ValidateIf,
  Min,
  IsEmail,
  IsBoolean,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { TrimmedNonEmptyString } from '../../common/decorators/trimmed-non-empty-string.decorator.js';

export const REGISTER_INTAKE_ERROR_CODES = {
  summary: 'WORKSHOP_REGISTER_VALIDATION_FAILED',
  blank: 'WORKSHOP_REGISTER_FIELD_BLANK',
  tooLong: 'WORKSHOP_REGISTER_FIELD_TOO_LONG',
};

const TEXT_MAX_LENGTH = 200;

type RegisterIntakeContext = {
  customerId?: string;
};

export class RegisterIntakeDto {
  @ApiProperty()
  @TrimmedNonEmptyString(TEXT_MAX_LENGTH, REGISTER_INTAKE_ERROR_CODES)
  vin!: string;

  @ApiProperty()
  @TrimmedNonEmptyString(TEXT_MAX_LENGTH, REGISTER_INTAKE_ERROR_CODES)
  plate!: string;

  @ApiProperty()
  @TrimmedNonEmptyString(TEXT_MAX_LENGTH, REGISTER_INTAKE_ERROR_CODES)
  make!: string;

  @ApiProperty()
  @TrimmedNonEmptyString(TEXT_MAX_LENGTH, REGISTER_INTAKE_ERROR_CODES)
  model!: string;

  @ApiProperty()
  @IsInt()
  @Min(1900)
  year!: number;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  customerId?: string;

  /** Skip the email match and create a new customer even if the email exists (AUT-1943). */
  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  createNewCustomer?: boolean;

  @ApiPropertyOptional()
  @ValidateIf((o: RegisterIntakeContext) => !o.customerId)
  @TrimmedNonEmptyString(TEXT_MAX_LENGTH, REGISTER_INTAKE_ERROR_CODES)
  firstName?: string;

  @ApiPropertyOptional()
  @ValidateIf((o: RegisterIntakeContext) => !o.customerId)
  @TrimmedNonEmptyString(TEXT_MAX_LENGTH, REGISTER_INTAKE_ERROR_CODES)
  lastName?: string;

  // A form sends an empty field as ""; blank text means "not provided".
  @ApiPropertyOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsEmail()
  @IsOptional()
  email?: string;

  @ApiPropertyOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsString()
  @IsOptional()
  phone?: string;

  // Explicit confirmation to hand an existing vehicle (same VIN) over to the given customer and plate.
  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  confirmOwnerChange?: boolean;
}
