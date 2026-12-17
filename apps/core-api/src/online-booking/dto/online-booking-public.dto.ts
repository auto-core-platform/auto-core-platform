import { PhoneNumber } from '../../common/decorators/phone-number.decorator.js';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsIn,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';

export class SubmitBookingRequestDto {
  @ApiProperty({ description: 'Base64 JSON solution of the ALTCHA challenge.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2048)
  altcha!: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  appointmentTypeId!: string;

  @ApiProperty({ maxLength: 120 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  customerName!: string;

  @ApiProperty({ maxLength: 254 })
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiProperty({ maxLength: 20 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(20)
  plate!: string;

  @ApiPropertyOptional({ maxLength: 40 })
  @IsOptional()
  @PhoneNumber()
  phone?: string;

  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  vehicleLabel?: string;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  message?: string;

  @ApiPropertyOptional({ enum: ['de', 'en'], default: 'de' })
  @IsOptional()
  @IsIn(['de', 'en'])
  locale?: 'de' | 'en';
}

export class VerifyBookingRequestDto {
  @ApiProperty({ description: 'Six digit code from the email.' })
  @Matches(/^\d{6}$/)
  code!: string;

  @ApiProperty({ description: 'Start of the chosen slot (ISO 8601).' })
  @IsISO8601()
  slotStartAt!: string;
}

export class AltchaChallengeResponseDto {
  @ApiProperty({ example: 'SHA-256' })
  algorithm!: string;

  @ApiProperty()
  challenge!: string;

  @ApiProperty()
  maxnumber!: number;

  @ApiProperty()
  salt!: string;

  @ApiProperty()
  signature!: string;
}

export class SubmitBookingRequestResponseDto {
  @ApiProperty({ format: 'uuid' })
  requestId!: string;
}

export class BookingHoldResponseDto {
  @ApiProperty({ format: 'uuid' })
  requestId!: string;

  @ApiProperty({ enum: ['HELD'] })
  status!: 'HELD';

  @ApiProperty({ format: 'date-time' })
  slotStartAt!: string;

  @ApiProperty({ format: 'date-time' })
  slotEndAt!: string;

  @ApiProperty({ format: 'date-time' })
  holdExpiresAt!: string;
}
