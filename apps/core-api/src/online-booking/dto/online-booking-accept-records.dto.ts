import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsOptional,
  IsString,
  MaxLength,
  Matches,
  ValidateIf,
} from 'class-validator';
import { PhoneNumber } from '../../common/decorators/phone-number.decorator.js';
import { TrimText } from '../../common/validation/trimmed-text.js';
import {
  SINGLE_LINE_OPTIONS,
  SINGLE_LINE_TEXT,
} from '../../customer/dto/create-customer.dto.js';
import { CUSTOMER_VALIDATION_FAILED } from '../../customer/dto/customer-validation-codes.js';
import { VehiclePlate } from '../../vehicle/dto/vehicle-text-limits.js';

/** AUT-3807: values staff corrected for the new customer; a field left out keeps the requested value. */
export class AcceptNewCustomerDto {
  @ApiPropertyOptional({ maxLength: 120 })
  @TrimText()
  @IsString()
  @MaxLength(120)
  @Matches(SINGLE_LINE_TEXT, SINGLE_LINE_OPTIONS)
  @IsOptional()
  firstName?: string;

  @ApiPropertyOptional({ maxLength: 120 })
  @TrimText()
  @IsString()
  @MaxLength(120)
  @Matches(SINGLE_LINE_TEXT, SINGLE_LINE_OPTIONS)
  @IsOptional()
  lastName?: string;

  @ApiPropertyOptional({ maxLength: 200 })
  @TrimText()
  @IsString()
  @MaxLength(200)
  @Matches(SINGLE_LINE_TEXT, SINGLE_LINE_OPTIONS)
  @IsOptional()
  companyName?: string;

  @ApiPropertyOptional({ maxLength: 40, description: 'Blank stores none.' })
  @PhoneNumber({ summary: CUSTOMER_VALIDATION_FAILED })
  @IsOptional()
  phone?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 254,
    description: 'Blank or null stores none.',
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() || null : value,
  )
  @IsEmail(
    {},
    {
      context: { summary: CUSTOMER_VALIDATION_FAILED, code: 'invalid_email' },
    },
  )
  @MaxLength(254)
  @IsOptional()
  email?: string | null;
}

/** AUT-3807: values staff corrected for the new vehicle. */
export class AcceptNewVehicleDto {
  @ApiPropertyOptional({ maxLength: 15 })
  @ValidateIf((_dto, value: unknown) => value !== undefined)
  @TrimText()
  @IsString()
  @VehiclePlate()
  plate?: string;
}
