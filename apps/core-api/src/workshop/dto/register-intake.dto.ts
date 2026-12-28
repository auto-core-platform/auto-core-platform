import {
  IsString,
  IsInt,
  IsOptional,
  ValidateIf,
  IsEmail,
  IsBoolean,
  IsIn,
  MaxLength,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  PHONE_NUMBER_MAX_LENGTH,
  PhoneNumber,
} from '../../common/decorators/phone-number.decorator.js';
import { TrimmedNonEmptyString } from '../../common/decorators/trimmed-non-empty-string.decorator.js';

export const REGISTER_INTAKE_ERROR_CODES = {
  summary: 'WORKSHOP_REGISTER_VALIDATION_FAILED',
  blank: 'WORKSHOP_REGISTER_FIELD_BLANK',
  tooLong: 'WORKSHOP_REGISTER_FIELD_TOO_LONG',
};

const TEXT_MAX_LENGTH = 200;

export const INTAKE_CUSTOMER_TYPES = ['PRIVATE', 'COMPANY'] as const;

type RegisterIntakeContext = {
  customerId?: string;
  customerType?: string;
  vin?: unknown;
  plate?: unknown;
};

const isBlank = (value: unknown): boolean =>
  typeof value !== 'string' || value.trim() === '';

// A walk-in without registration papers gives the plate only: plate OR VIN is enough (AUT-1948).
// A present non-string (e.g. a number) must still reach @IsString.
const isPresent = (value: unknown): boolean =>
  value !== undefined && value !== null && value !== '';
const isNewPrivate = (o: RegisterIntakeContext) =>
  !o.customerId && o.customerType !== 'COMPANY';
const isNewCompany = (o: RegisterIntakeContext) =>
  !o.customerId && o.customerType === 'COMPANY';
const optionalText = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || undefined : value;
const vinNeedsCheck = (o: RegisterIntakeContext) =>
  isPresent(o.vin) || isBlank(o.plate);
const plateNeedsCheck = (o: RegisterIntakeContext) =>
  isPresent(o.plate) || isBlank(o.vin);

export class RegisterIntakeDto {
  @ApiPropertyOptional({ description: 'Required when plate is missing' })
  @ValidateIf(vinNeedsCheck)
  @TrimmedNonEmptyString(TEXT_MAX_LENGTH, REGISTER_INTAKE_ERROR_CODES)
  vin?: string;

  @ApiPropertyOptional({ description: 'Required when vin is missing' })
  @ValidateIf(plateNeedsCheck)
  @TrimmedNonEmptyString(TEXT_MAX_LENGTH, REGISTER_INTAKE_ERROR_CODES)
  plate?: string;

  @ApiProperty()
  @TrimmedNonEmptyString(TEXT_MAX_LENGTH, REGISTER_INTAKE_ERROR_CODES)
  make!: string;

  @ApiProperty()
  @TrimmedNonEmptyString(TEXT_MAX_LENGTH, REGISTER_INTAKE_ERROR_CODES)
  model!: string;

  @ApiPropertyOptional({
    description: 'Omitted when unknown (e.g. booked on the phone).',
  })
  @IsOptional()
  @IsInt()
  year?: number;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  customerId?: string;

  /** Skip the email match and create a new customer even if the email exists (AUT-1943). */
  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  createNewCustomer?: boolean;

  /** AUT-3925: a new customer is a private person unless this says company. */
  @ApiPropertyOptional({ enum: INTAKE_CUSTOMER_TYPES })
  @IsOptional()
  @IsIn(INTAKE_CUSTOMER_TYPES)
  customerType?: (typeof INTAKE_CUSTOMER_TYPES)[number];

  @ApiPropertyOptional({ description: 'Required for a new company customer' })
  @ValidateIf(isNewCompany)
  @TrimmedNonEmptyString(TEXT_MAX_LENGTH, REGISTER_INTAKE_ERROR_CODES)
  companyName?: string;

  @ApiPropertyOptional({ maxLength: 32 })
  @Transform(optionalText)
  @IsString()
  @MaxLength(32)
  @IsOptional()
  vatId?: string;

  @ApiPropertyOptional({
    description: 'Required for a private customer; a company’s contact person',
  })
  @Transform(
    ({ value, obj }: { value: unknown; obj: RegisterIntakeContext }) =>
      obj.customerType === 'COMPANY' ? optionalText({ value }) : value,
  )
  @ValidateIf(
    (o: RegisterIntakeContext & { firstName?: unknown }) =>
      isNewPrivate(o) || (isNewCompany(o) && o.firstName !== undefined),
  )
  @TrimmedNonEmptyString(TEXT_MAX_LENGTH, REGISTER_INTAKE_ERROR_CODES)
  firstName?: string;

  @ApiPropertyOptional()
  @Transform(
    ({ value, obj }: { value: unknown; obj: RegisterIntakeContext }) =>
      obj.customerType === 'COMPANY' ? optionalText({ value }) : value,
  )
  @ValidateIf(
    (o: RegisterIntakeContext & { lastName?: unknown }) =>
      isNewPrivate(o) || (isNewCompany(o) && o.lastName !== undefined),
  )
  @TrimmedNonEmptyString(TEXT_MAX_LENGTH, REGISTER_INTAKE_ERROR_CODES)
  lastName?: string;

  /** AUT-2479: a new customer needs the full address, an existing one keeps its own. */
  @ApiPropertyOptional()
  @ValidateIf((o: RegisterIntakeContext) => !o.customerId)
  @TrimmedNonEmptyString(TEXT_MAX_LENGTH, REGISTER_INTAKE_ERROR_CODES)
  addressStreet?: string;

  @ApiPropertyOptional()
  @ValidateIf((o: RegisterIntakeContext) => !o.customerId)
  @TrimmedNonEmptyString(TEXT_MAX_LENGTH, REGISTER_INTAKE_ERROR_CODES)
  addressZip?: string;

  @ApiPropertyOptional()
  @ValidateIf((o: RegisterIntakeContext) => !o.customerId)
  @TrimmedNonEmptyString(TEXT_MAX_LENGTH, REGISTER_INTAKE_ERROR_CODES)
  addressCity?: string;

  /** ISO 3166-1 alpha-2; empty means AT. */
  @ApiPropertyOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() || undefined : value,
  )
  @IsString()
  @MaxLength(100)
  @IsOptional()
  addressCountry?: string;

  // A form sends an empty field as ""; blank text means "not provided".
  @ApiPropertyOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() || undefined : value,
  )
  @IsEmail()
  @IsOptional()
  email?: string;

  @ApiPropertyOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @ApiPropertyOptional({ maxLength: PHONE_NUMBER_MAX_LENGTH })
  @PhoneNumber()
  @IsOptional()
  phone?: string;

  // Explicit confirmation to hand an existing vehicle (same VIN) over to the given customer and plate.
  @ApiPropertyOptional()
  @IsBoolean()
  @IsOptional()
  confirmOwnerChange?: boolean;
}
