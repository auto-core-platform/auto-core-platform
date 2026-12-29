import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

export class WorkshopAppointmentMailPreviewDto {
  @ApiProperty({ type: String, nullable: true })
  subject!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The mail text as it will be sent; null when no mail can be built.',
  })
  text!: string | null;
}

/** A visit that is being booked: an existing order (`orderId`) or a new one for `vehicleId`. */
export class PreviewAppointmentConfirmationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  orderId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  vehicleId?: string;

  /** Start of the work. */
  @ApiProperty({ type: String, format: 'date-time' })
  @IsISO8601()
  startAt!: string;

  @ApiPropertyOptional({ type: String, format: 'date-time' })
  @IsOptional()
  @IsISO8601()
  bringAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  customerWaits?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  keyDrop?: boolean;

  /** Promised pickup typed for a new booking (AUT-4130). */
  @ApiPropertyOptional({ type: String, format: 'date-time' })
  @IsOptional()
  @IsISO8601()
  pickupPromisedAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  reportedIssue?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  appointmentTypeId?: string;
}
