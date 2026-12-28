import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

/** Phone consent the customer gives or withdraws while a contact is recorded (Pickerl dialog and follow-up). */
export class PhoneConsentChangeDto {
  @ApiPropertyOptional({
    description:
      'When true, immediately revokes active PHONE consents for PICKERL_REMINDER and SERVICE_REMINDER.',
  })
  @IsOptional()
  @IsBoolean()
  revoke_phone_consent?: boolean;

  @ApiPropertyOptional({
    description:
      'When true, records a PHONE consent (PICKERL_REMINDER and SERVICE_REMINDER) given by the customer. Requires the consent text fields; rejected for restricted customers.',
  })
  @IsOptional()
  @IsBoolean()
  grant_phone_consent?: boolean;

  @ApiPropertyOptional({ description: 'Version of the consent wording shown.' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  phone_consent_text_version?: string;

  @ApiPropertyOptional({ description: 'Consent wording exactly as shown.' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  phone_consent_text_snapshot?: string;

  @ApiPropertyOptional({ description: 'Language (e.g. de) of the wording.' })
  @IsOptional()
  @IsString()
  @MaxLength(8)
  phone_consent_text_language?: string;
}
