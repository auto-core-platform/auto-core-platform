import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CustomerPhoneKind } from '@prisma/client';
import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import {
  SINGLE_LINE_OPTIONS,
  SINGLE_LINE_TEXT,
} from './create-customer.dto.js';

/** Longer than a valid number, so an imported legacy value can be sent back unchanged. */
const PHONE_TEXT_MAX_LENGTH = 500;
const PHONE_NOTE_MAX_LENGTH = 100;

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

/** AUT-4905: one phone number of a customer. */
export class CustomerPhoneNumberDto {
  @ApiProperty()
  phone!: string;

  @ApiProperty({
    enum: CustomerPhoneKind,
    enumName: 'CustomerPhoneKind',
    nullable: true,
  })
  kind!: CustomerPhoneKind | null;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;
}

/** Optional list beside a shown `phone`: the other numbers of the same customer. */
export function ApiFurtherPhones(): PropertyDecorator {
  return applyDecorators(
    ApiPropertyOptional({
      type: () => [CustomerPhoneNumberDto],
      description:
        'The other phone numbers, without the preferred one. Missing = not loaded on this answer.',
    }),
  );
}

export class CustomerPhoneNumberInputDto {
  // The number rule lives in the service: a stored legacy number stays valid (AUT-4905).
  @ApiProperty({ maxLength: PHONE_TEXT_MAX_LENGTH })
  @Transform(trim)
  @IsString()
  @MaxLength(PHONE_TEXT_MAX_LENGTH)
  phone!: string;

  @ApiPropertyOptional({
    enum: CustomerPhoneKind,
    enumName: 'CustomerPhoneKind',
    nullable: true,
  })
  @IsEnum(CustomerPhoneKind)
  @IsOptional()
  kind?: CustomerPhoneKind | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: PHONE_NOTE_MAX_LENGTH,
  })
  @Transform(trim)
  @IsString()
  @MaxLength(PHONE_NOTE_MAX_LENGTH)
  @Matches(SINGLE_LINE_TEXT, SINGLE_LINE_OPTIONS)
  @IsOptional()
  note?: string | null;
}
