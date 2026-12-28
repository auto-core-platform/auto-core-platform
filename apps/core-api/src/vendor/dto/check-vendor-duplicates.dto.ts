import { IsOptional, IsString, MaxLength } from 'class-validator';
import { TrimmedNonEmptyString } from '../../common/decorators/trimmed-non-empty-string.decorator.js';
import { VENDOR_NAME_MAX_LENGTH } from './create-vendor.dto.js';

/** Sent as a body: an IBAN must not end up in a URL or in request logs. */
export class CheckVendorDuplicatesDto {
  @TrimmedNonEmptyString(VENDOR_NAME_MAX_LENGTH)
  @IsOptional()
  name?: string;

  @IsString()
  @MaxLength(320)
  @IsOptional()
  email?: string;

  @IsString()
  @MaxLength(40)
  @IsOptional()
  vatId?: string;

  @IsString()
  @MaxLength(60)
  @IsOptional()
  iban?: string;

  @IsString()
  @MaxLength(64)
  @IsOptional()
  excludeId?: string;
}
